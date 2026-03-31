import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RateLimiter } from '../exchanges/rate-limiter';

describe('RateLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts with maxTokens available', () => {
    const limiter = new RateLimiter(10, 10, 1000);
    expect(limiter.availableTokens).toBe(10);
  });

  it('tryAcquire consumes tokens and returns true', () => {
    const limiter = new RateLimiter(10, 10, 1000);
    expect(limiter.tryAcquire(3)).toBe(true);
    expect(limiter.availableTokens).toBe(7);
  });

  it('tryAcquire returns false when not enough tokens', () => {
    const limiter = new RateLimiter(5, 5, 1000);
    expect(limiter.tryAcquire(3)).toBe(true);
    expect(limiter.tryAcquire(3)).toBe(false); // only 2 left
    expect(limiter.availableTokens).toBe(2);
  });

  it('tryAcquire defaults to weight=1', () => {
    const limiter = new RateLimiter(2, 2, 1000);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });

  it('burst: exhausts all tokens', () => {
    const limiter = new RateLimiter(5, 5, 1000);
    for (let i = 0; i < 5; i++) {
      expect(limiter.tryAcquire(1)).toBe(true);
    }
    expect(limiter.tryAcquire(1)).toBe(false);
    expect(limiter.availableTokens).toBe(0);
  });

  it('recovery: tokens refill after interval', () => {
    const limiter = new RateLimiter(10, 10, 1000);

    // Exhaust all tokens
    for (let i = 0; i < 10; i++) {
      limiter.tryAcquire(1);
    }
    expect(limiter.availableTokens).toBe(0);

    // Advance time by one refill interval
    vi.advanceTimersByTime(1000);

    // Tokens should be refilled
    expect(limiter.availableTokens).toBe(10);
  });

  it('refill is capped at maxTokens', () => {
    const limiter = new RateLimiter(10, 10, 1000);

    // Use 3 tokens
    limiter.tryAcquire(3);
    expect(limiter.availableTokens).toBe(7);

    // Advance time by one interval
    vi.advanceTimersByTime(1000);

    // Should refill to max, not max + 7
    expect(limiter.availableTokens).toBe(10);
  });

  it('partial interval does not refill tokens', () => {
    const limiter = new RateLimiter(10, 10, 1000);

    // Exhaust all tokens
    for (let i = 0; i < 10; i++) {
      limiter.tryAcquire(1);
    }

    // Advance by less than one interval
    vi.advanceTimersByTime(500);

    expect(limiter.availableTokens).toBe(0);
  });

  it('multiple intervals refill proportionally', () => {
    const limiter = new RateLimiter(100, 50, 1000);

    // Exhaust all tokens
    limiter.tryAcquire(100);
    expect(limiter.availableTokens).toBe(0);

    // Advance by 2 intervals (should add 50 * 2 = 100, capped at 100)
    vi.advanceTimersByTime(2000);
    expect(limiter.availableTokens).toBe(100);
  });

  it('acquire resolves immediately when tokens are available', async () => {
    const limiter = new RateLimiter(10, 10, 1000);
    await limiter.acquire(5);
    expect(limiter.availableTokens).toBe(5);
  });

  it('acquire throws when weight exceeds maxTokens', async () => {
    const limiter = new RateLimiter(5, 5, 1000);
    await expect(limiter.acquire(10)).rejects.toThrow('exceeds maxTokens');
  });

  it('acquire waits for tokens when none available', async () => {
    const limiter = new RateLimiter(5, 5, 1000);

    // Exhaust all tokens
    limiter.tryAcquire(5);

    let resolved = false;
    const acquirePromise = limiter.acquire(1).then(() => {
      resolved = true;
    });

    // Should not resolve immediately
    await vi.advanceTimersByTimeAsync(10);
    expect(resolved).toBe(false);

    // Advance to trigger refill
    await vi.advanceTimersByTimeAsync(1000);

    await acquirePromise;
    expect(resolved).toBe(true);
  });

  it('sustained rate: can acquire at refill rate over time', () => {
    const limiter = new RateLimiter(10, 10, 1000);

    // Use all 10 tokens
    for (let i = 0; i < 10; i++) {
      expect(limiter.tryAcquire(1)).toBe(true);
    }
    expect(limiter.tryAcquire(1)).toBe(false);

    // After 1 interval, should have 10 tokens again
    vi.advanceTimersByTime(1000);
    for (let i = 0; i < 10; i++) {
      expect(limiter.tryAcquire(1)).toBe(true);
    }
    expect(limiter.tryAcquire(1)).toBe(false);

    // After another interval
    vi.advanceTimersByTime(1000);
    for (let i = 0; i < 10; i++) {
      expect(limiter.tryAcquire(1)).toBe(true);
    }
    expect(limiter.tryAcquire(1)).toBe(false);
  });

  it('default parameters are Binance-compatible', () => {
    const limiter = new RateLimiter();
    expect(limiter.availableTokens).toBe(1200);
  });

  it('weighted acquire consumes correct number of tokens', () => {
    const limiter = new RateLimiter(100, 100, 1000);
    expect(limiter.tryAcquire(40)).toBe(true);
    expect(limiter.availableTokens).toBe(60);
    expect(limiter.tryAcquire(40)).toBe(true);
    expect(limiter.availableTokens).toBe(20);
    expect(limiter.tryAcquire(40)).toBe(false);
    expect(limiter.availableTokens).toBe(20);
  });
});
