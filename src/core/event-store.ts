import { EventBus } from './event-bus';

/**
 * Minimal raw-SQL database interface for the EventStore.
 * The main IDatabase in the project exposes domain-specific methods;
 * EventStore needs low-level SQL access instead.
 */
export interface RawDatabase {
  run(sql: string, params?: any[]): void;
  all(sql: string, params?: any[]): any[];
  get(sql: string, params?: any[]): any | undefined;
}

export interface StoredEvent {
  id: number;
  type: string;
  payload: Record<string, any>;
  traceId: string | null;
  timestamp: number;
  sequence: number;
}

export interface EventQueryOptions {
  type?: string;
  since?: number;    // timestamp ms
  until?: number;    // timestamp ms
  traceId?: string;
  limit?: number;    // default 100
  offset?: number;   // default 0
}

/**
 * Append-only event store backed by SQLite.
 * Persists events to the `events` table and supports rich querying.
 */
export class EventStore {
  private sequence: number = 0;

  constructor(private db: RawDatabase) {
    // Initialize sequence from the DB max
    const row = this.db.get('SELECT MAX(sequence) as maxSeq FROM events');
    if (row?.maxSeq) {
      this.sequence = row.maxSeq;
    }
  }

  append(type: string, payload: Record<string, any>, traceId?: string): StoredEvent {
    this.sequence++;
    const timestamp = Date.now();
    const payloadJson = JSON.stringify(payload);

    this.db.run(
      'INSERT INTO events (type, payload_json, trace_id, timestamp, sequence) VALUES (?, ?, ?, ?, ?)',
      [type, payloadJson, traceId ?? null, timestamp, this.sequence],
    );

    return {
      id: this.sequence,
      type,
      payload,
      traceId: traceId ?? null,
      timestamp,
      sequence: this.sequence,
    };
  }

  query(options: EventQueryOptions = {}): StoredEvent[] {
    const conditions: string[] = [];
    const params: any[] = [];

    if (options.type) { conditions.push('type = ?'); params.push(options.type); }
    if (options.since) { conditions.push('timestamp >= ?'); params.push(options.since); }
    if (options.until) { conditions.push('timestamp <= ?'); params.push(options.until); }
    if (options.traceId) { conditions.push('trace_id = ?'); params.push(options.traceId); }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = options.limit ?? 100;
    const offset = options.offset ?? 0;

    const rows = this.db.all(
      `SELECT id, type, payload_json, trace_id, timestamp, sequence FROM events ${where} ORDER BY sequence ASC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    return rows.map((row: any) => ({
      id: row.id,
      type: row.type,
      payload: JSON.parse(row.payload_json),
      traceId: row.trace_id,
      timestamp: row.timestamp,
      sequence: row.sequence,
    }));
  }

  getByTraceId(traceId: string): StoredEvent[] {
    return this.query({ traceId, limit: 1000 });
  }

  getSequenceRange(from: number, to: number): StoredEvent[] {
    const rows = this.db.all(
      'SELECT id, type, payload_json, trace_id, timestamp, sequence FROM events WHERE sequence >= ? AND sequence <= ? ORDER BY sequence ASC',
      [from, to],
    );
    return rows.map((row: any) => ({
      id: row.id,
      type: row.type,
      payload: JSON.parse(row.payload_json),
      traceId: row.trace_id,
      timestamp: row.timestamp,
      sequence: row.sequence,
    }));
  }

  getLastSequence(): number {
    return this.sequence;
  }

  count(type?: string): number {
    if (type) {
      const row = this.db.get('SELECT COUNT(*) as cnt FROM events WHERE type = ?', [type]);
      return row?.cnt ?? 0;
    }
    const row = this.db.get('SELECT COUNT(*) as cnt FROM events');
    return row?.cnt ?? 0;
  }

  /** Purge events older than given timestamp. Returns the number of deleted rows. */
  purge(beforeTimestamp: number): number {
    const countRow = this.db.get('SELECT COUNT(*) as cnt FROM events WHERE timestamp < ?', [beforeTimestamp]);
    const count = countRow?.cnt ?? 0;
    this.db.run('DELETE FROM events WHERE timestamp < ?', [beforeTimestamp]);
    return count;
  }

  /**
   * Subscribe to an EventBus and auto-persist matching events.
   * @param bus - The EventBus to listen on.
   * @param eventTypes - Explicit list of event type strings to subscribe to (required).
   * @returns An unsubscribe function that removes all listeners.
   */
  subscribe(bus: EventBus, eventTypes?: string[]): () => void {
    if (!eventTypes) {
      throw new Error('EventStore.subscribe() requires explicit eventTypes array');
    }

    const unsubscribers: Array<() => void> = [];

    const createHandler = (event: string) => (payload: any) => {
      const traceId = payload?.__traceId || undefined;
      const cleanPayload = { ...payload };
      delete cleanPayload.__traceId;
      this.append(event, cleanPayload, traceId);
    };

    for (const type of eventTypes) {
      unsubscribers.push(bus.on(type, createHandler(type)));
    }

    return () => { unsubscribers.forEach(unsub => unsub()); };
  }
}
