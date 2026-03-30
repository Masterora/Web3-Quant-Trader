import { getLogger } from '../utils/logger';

export type EventHandler<T = any> = (payload: T) => void | Promise<void>;

/**
 * Simple typed event bus for decoupled communication between components.
 */
export class EventBus {
  private handlers = new Map<string, Set<EventHandler>>();
  private logger = getLogger();

  /**
   * Subscribe to an event. Returns an unsubscribe function.
   */
  on<T = any>(event: string, handler: EventHandler<T>): () => void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    this.handlers.get(event)!.add(handler);

    return () => this.off(event, handler);
  }

  /**
   * Unsubscribe a handler from an event.
   */
  off(event: string, handler: EventHandler): void {
    this.handlers.get(event)?.delete(handler);
  }

  /**
   * Emit an event asynchronously. All handlers run concurrently.
   * Errors in individual handlers are caught and logged.
   */
  async emit<T = any>(event: string, payload: T): Promise<void> {
    const handlers = this.handlers.get(event);
    if (!handlers || handlers.size === 0) return;

    const results = await Promise.allSettled(
      Array.from(handlers).map(handler => {
        try {
          const result = handler(payload);
          return result instanceof Promise ? result : Promise.resolve();
        } catch (err) {
          return Promise.reject(err);
        }
      })
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error(`Event handler error [${event}]: ${result.reason}`);
      }
    }
  }

  /**
   * Emit an event synchronously (fire-and-forget).
   * Use for high-frequency events like price ticks where you don't need to await handlers.
   */
  emitSync<T = any>(event: string, payload: T): void {
    const handlers = this.handlers.get(event);
    if (!handlers || handlers.size === 0) return;

    for (const handler of handlers) {
      try {
        const result = handler(payload);
        if (result instanceof Promise) {
          result.catch(err => this.logger.error(`Event handler error [${event}]: ${err}`));
        }
      } catch (err) {
        this.logger.error(`Event handler error [${event}]: ${err}`);
      }
    }
  }

  /**
   * Subscribe to an event, but only fire once then auto-unsubscribe.
   */
  once<T = any>(event: string, handler: EventHandler<T>): () => void {
    const wrapper: EventHandler<T> = (payload) => {
      this.off(event, wrapper);
      return handler(payload);
    };
    return this.on(event, wrapper);
  }

  /**
   * Remove all handlers for an event, or all handlers if no event specified.
   */
  removeAll(event?: string): void {
    if (event) {
      this.handlers.delete(event);
    } else {
      this.handlers.clear();
    }
  }

  /**
   * Get the number of handlers for an event.
   */
  listenerCount(event: string): number {
    return this.handlers.get(event)?.size ?? 0;
  }
}
