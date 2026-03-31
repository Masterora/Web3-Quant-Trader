/**
 * Token Bucket Rate Limiter
 *
 * Controls the rate of API requests to exchange endpoints.
 * Uses a token bucket algorithm: starts with maxTokens,
 * refills refillRate tokens every refillIntervalMs (capped at maxTokens).
 *
 * Default parameters are tuned for Binance: 1200 weight/min.
 */
export class RateLimiter {
  private tokens: number;
  private lastRefill: number;
  private waitQueue: { weight: number; resolve: () => void }[] = [];

  constructor(
    private maxTokens: number = 1200,
    private refillRate: number = 1200,
    private refillIntervalMs: number = 60_000,
  ) {
    this.tokens = maxTokens;
    this.lastRefill = Date.now();
  }

  /**
   * Refill tokens based on elapsed time since last refill.
   */
  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;

    if (elapsed >= this.refillIntervalMs) {
      // How many full intervals have passed
      const intervals = Math.floor(elapsed / this.refillIntervalMs);
      this.tokens = Math.min(this.maxTokens, this.tokens + this.refillRate * intervals);
      this.lastRefill += intervals * this.refillIntervalMs;
    }
  }

  /**
   * Drain the wait queue: resolve waiters whose tokens are now available.
   */
  private drainQueue(): void {
    while (this.waitQueue.length > 0) {
      const next = this.waitQueue[0];
      this.refill();
      if (this.tokens >= next.weight) {
        this.tokens -= next.weight;
        this.waitQueue.shift();
        next.resolve();
      } else {
        break;
      }
    }
  }

  /**
   * Blocking acquire: waits until enough tokens are available.
   * @param weight - Number of tokens to consume (default: 1)
   */
  async acquire(weight: number = 1): Promise<void> {
    if (weight > this.maxTokens) {
      throw new Error(
        `Requested weight ${weight} exceeds maxTokens ${this.maxTokens}`,
      );
    }

    this.refill();

    // If tokens are available and nobody is waiting, consume immediately
    if (this.waitQueue.length === 0 && this.tokens >= weight) {
      this.tokens -= weight;
      return;
    }

    // Otherwise, enqueue and wait
    return new Promise<void>((resolve) => {
      this.waitQueue.push({ weight, resolve });
      this.scheduleDrain();
    });
  }

  /**
   * Non-blocking acquire: returns true if tokens were consumed, false otherwise.
   * @param weight - Number of tokens to consume (default: 1)
   */
  tryAcquire(weight: number = 1): boolean {
    this.refill();
    if (this.tokens >= weight) {
      this.tokens -= weight;
      return true;
    }
    return false;
  }

  /**
   * Schedule a drain of the wait queue after the next refill interval.
   */
  private scheduleDrain(): void {
    const timeUntilRefill = this.refillIntervalMs - (Date.now() - this.lastRefill);
    const delay = Math.max(timeUntilRefill, 10);
    setTimeout(() => this.drainQueue(), delay);
  }

  /**
   * Returns the current number of available tokens (useful for testing/monitoring).
   */
  get availableTokens(): number {
    this.refill();
    return this.tokens;
  }
}
