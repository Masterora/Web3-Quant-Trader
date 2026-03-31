import { getLogger } from '../utils/logger';

export interface HeartbeatStatus {
  lastBeat: number;
  isHealthy: boolean;
  uptimeMs: number;
}

/**
 * Heartbeat + watchdog.
 *
 * - `start()` begins a periodic self-beat plus a watchdog that fires if no
 *   beat arrives within `watchdogTimeout` ms.
 * - External code (e.g. the main trading loop) should call `beat()` on every
 *   iteration to prove liveness.
 * - If the watchdog detects staleness it invokes the `onStale` callback.
 */
export class Heartbeat {
  private timer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private lastBeat = 0;
  private startedAt = 0;
  private watchdogTimeout: number;
  private intervalMs: number;
  private logger = getLogger();

  constructor(
    private onStale?: (lastBeat: number) => void,
    options?: { watchdogTimeout?: number; intervalMs?: number },
  ) {
    this.watchdogTimeout = options?.watchdogTimeout ?? 60000;
    this.intervalMs = options?.intervalMs ?? 10000;
  }

  /**
   * Start the heartbeat interval and watchdog.
   */
  start(): void {
    this.startedAt = Date.now();
    this.lastBeat = Date.now();

    // Periodic self-beat
    this.timer = setInterval(() => {
      this.beat();
    }, this.intervalMs);

    // Start watchdog
    this.resetWatchdog();

    this.logger.info(`Heartbeat started (interval=${this.intervalMs}ms, watchdog=${this.watchdogTimeout}ms)`);
  }

  /**
   * Record a heartbeat. Resets the watchdog timer.
   */
  beat(): void {
    this.lastBeat = Date.now();
    this.resetWatchdog();
  }

  /**
   * Stop both the heartbeat interval and the watchdog.
   */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.logger.info('Heartbeat stopped');
  }

  /**
   * Return current heartbeat status.
   */
  getStatus(): HeartbeatStatus {
    const now = Date.now();
    return {
      lastBeat: this.lastBeat,
      isHealthy: this.lastBeat > 0 && (now - this.lastBeat) <= this.watchdogTimeout,
      uptimeMs: this.startedAt > 0 ? now - this.startedAt : 0,
    };
  }

  // ---- private ----

  private resetWatchdog(): void {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
    }
    this.watchdogTimer = setTimeout(() => {
      this.checkWatchdog();
    }, this.watchdogTimeout);

    // Don't let the watchdog keep the process alive during shutdown
    if (this.watchdogTimer.unref) {
      this.watchdogTimer.unref();
    }
  }

  private checkWatchdog(): void {
    const elapsed = Date.now() - this.lastBeat;
    if (elapsed >= this.watchdogTimeout) {
      this.logger.warn(`Heartbeat stale! Last beat was ${elapsed}ms ago (timeout=${this.watchdogTimeout}ms)`);
      if (this.onStale) {
        this.onStale(this.lastBeat);
      }
    }
  }
}
