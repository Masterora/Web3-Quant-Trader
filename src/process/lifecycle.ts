import { getLogger } from '../utils/logger';

export interface ShutdownHandler {
  name: string;
  fn: () => Promise<void>;
  priority: number;
}

/**
 * GracefulShutdown - manages ordered shutdown of all subsystems.
 *
 * Handlers are executed sequentially in ascending priority order (lower = first).
 * Each handler is wrapped in try/catch so one failure does not block the rest.
 * A hard timeout forces process.exit(1) if handlers take too long.
 */
export class GracefulShutdown {
  private handlers: ShutdownHandler[] = [];
  private isShuttingDown = false;
  private forceExitTimeout = 30000;
  private logger = getLogger();

  /**
   * Register a shutdown handler.
   * @param name   Human-readable label (used in logs).
   * @param fn     Async cleanup function.
   * @param priority Lower number = runs first. Default 100.
   */
  register(name: string, fn: () => Promise<void>, priority = 100): void {
    this.handlers.push({ name, fn, priority });
  }

  /**
   * Run all registered handlers in priority order, then exit.
   * @param reason Why we are shutting down (logged).
   */
  async shutdown(reason: string): Promise<void> {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;

    this.logger.info(`Graceful shutdown initiated: ${reason}`);

    // Hard timeout safety net
    const forceTimer = setTimeout(() => {
      this.logger.error('Shutdown timeout exceeded, forcing exit');
      process.exit(1);
    }, this.forceExitTimeout);

    // Ensure the timer does not keep the event loop alive if everything finishes early
    if (forceTimer.unref) {
      forceTimer.unref();
    }

    // Sort by priority ascending (lower = first)
    const sorted = [...this.handlers].sort((a, b) => a.priority - b.priority);

    for (const handler of sorted) {
      this.logger.info(`Shutting down: ${handler.name}...`);
      try {
        await handler.fn();
        this.logger.info(`Shutting down: ${handler.name} - done`);
      } catch (err) {
        this.logger.error(`Shutting down: ${handler.name} - failed: ${err}`);
      }
    }

    clearTimeout(forceTimer);
    this.logger.info('All shutdown handlers complete. Goodbye!');
    process.exit(0);
  }

  /**
   * Returns true while a shutdown is in progress.
   */
  isInProgress(): boolean {
    return this.isShuttingDown;
  }

  /**
   * Install process-level signal and error handlers that trigger graceful shutdown.
   */
  installSignalHandlers(): void {
    process.on('SIGINT', () => {
      this.shutdown('signal: SIGINT');
    });
    process.on('SIGTERM', () => {
      this.shutdown('signal: SIGTERM');
    });
    process.on('uncaughtException', (err: Error) => {
      this.logger.error(`Uncaught exception: ${err.stack || err}`);
      this.shutdown('uncaught exception');
    });
    process.on('unhandledRejection', (reason: unknown) => {
      this.logger.error(`Unhandled rejection: ${reason}`);
      this.shutdown('unhandled rejection');
    });
  }
}
