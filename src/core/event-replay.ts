import { EventStore } from './event-store';
import { EventBus } from './event-bus';

export interface ReplayOptions {
  since?: number;      // start timestamp
  until?: number;      // end timestamp
  speed?: number;      // 1.0 = realtime, 0 = instant (default)
  filter?: string[];   // event types to replay (all if undefined)
}

/**
 * Replays persisted events from an EventStore back through an EventBus.
 * Useful for state reconstruction, debugging, and testing.
 */
export class EventReplayer {
  private aborted: boolean = false;

  constructor(private store: EventStore, private bus: EventBus) {}

  /**
   * Replay events matching the given options.
   * @returns The number of events replayed.
   */
  async replay(options: ReplayOptions = {}): Promise<number> {
    this.aborted = false;

    const events = this.store.query({
      since: options.since,
      until: options.until,
      limit: 100000,
    });

    let filtered = events;
    if (options.filter && options.filter.length > 0) {
      const filterSet = new Set(options.filter);
      filtered = events.filter(e => filterSet.has(e.type));
    }

    if (filtered.length === 0) return 0;

    let replayed = 0;
    const speed = options.speed ?? 0;

    for (let i = 0; i < filtered.length; i++) {
      if (this.aborted) break;

      const event = filtered[i];

      // If speed > 0, wait proportional to real-time gaps between events
      if (speed > 0 && i > 0) {
        const gap = filtered[i].timestamp - filtered[i - 1].timestamp;
        if (gap > 0) {
          await this.delay(gap / speed);
        }
      }

      await this.bus.emit(event.type, event.payload);
      replayed++;
    }

    return replayed;
  }

  /** Abort an in-progress replay. */
  stop(): void {
    this.aborted = true;
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, Math.min(ms, 5000)));
  }
}
