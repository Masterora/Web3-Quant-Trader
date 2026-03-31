import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';
import { TypedEventBus } from '../core/typed-event-bus';
import { EventStore, RawDatabase } from '../core/event-store';
import { EventReplayer } from '../core/event-replay';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// ---------------------------------------------------------------------------
// Mock RawDatabase — stores events in an in-memory array and handles
// the specific SQL patterns that EventStore uses.
// ---------------------------------------------------------------------------
function createMockDb(): RawDatabase {
  const events: any[] = [];
  let autoId = 0;

  return {
    run(sql: string, params?: any[]) {
      if (sql.startsWith('CREATE') || sql.startsWith('create')) return;

      if (sql.includes('INSERT INTO events')) {
        autoId++;
        events.push({
          id: autoId,
          type: params?.[0],
          payload_json: params?.[1],
          trace_id: params?.[2] ?? null,
          timestamp: params?.[3],
          sequence: params?.[4],
        });
        return;
      }

      if (sql.includes('DELETE FROM events')) {
        // purge: DELETE FROM events WHERE timestamp < ?
        const ts = params?.[0];
        let i = events.length;
        while (i--) {
          if (events[i].timestamp < ts) {
            events.splice(i, 1);
          }
        }
        return;
      }
    },

    all(sql: string, params?: any[]) {
      let result = [...events];

      // Parse WHERE conditions from the specific SQL queries EventStore uses
      if (sql.includes('WHERE')) {
        // Sequence range query
        if (sql.includes('sequence >= ?') && sql.includes('sequence <= ?')) {
          const from = params?.[0];
          const to = params?.[1];
          return result
            .filter(e => e.sequence >= from && e.sequence <= to)
            .sort((a, b) => a.sequence - b.sequence);
        }

        // General query with dynamic conditions
        const conditions: Array<(e: any) => boolean> = [];
        let paramIdx = 0;

        // Extract individual conditions by checking the SQL string
        const sqlParts = sql.substring(sql.indexOf('WHERE') + 5);
        const orderIdx = sqlParts.indexOf('ORDER BY');
        const whereClause = orderIdx >= 0 ? sqlParts.substring(0, orderIdx) : sqlParts;

        // type = ?
        if (whereClause.includes('type = ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.type === val);
        }
        // timestamp >= ?
        if (whereClause.includes('timestamp >= ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.timestamp >= val);
        }
        // timestamp <= ?
        if (whereClause.includes('timestamp <= ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.timestamp <= val);
        }
        // trace_id = ?
        if (whereClause.includes('trace_id = ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.trace_id === val);
        }

        result = result.filter(e => conditions.every(cond => cond(e)));
      }

      // Sort by sequence ASC
      result.sort((a, b) => a.sequence - b.sequence);

      // LIMIT and OFFSET — they are always the last two params for general queries
      if (sql.includes('LIMIT ?')) {
        // Find param positions for LIMIT and OFFSET
        const limitParamCount = (sql.match(/\?/g) || []).length;
        const allParams = params || [];
        const offset = sql.includes('OFFSET ?') ? allParams[limitParamCount - 1] : 0;
        const limit = sql.includes('OFFSET ?') ? allParams[limitParamCount - 2] : allParams[limitParamCount - 1];
        result = result.slice(offset, offset + limit);
      }

      return result;
    },

    get(sql: string, params?: any[]) {
      if (sql.includes('MAX(sequence)')) {
        const max = events.reduce((m: number, e: any) => Math.max(m, e.sequence || 0), 0);
        return { maxSeq: max || null };
      }
      if (sql.includes('COUNT(*)')) {
        if (sql.includes('type = ?') && params && params.length > 0) {
          return { cnt: events.filter(e => e.type === params[0]).length };
        }
        if (sql.includes('timestamp <') && params && params.length > 0) {
          return { cnt: events.filter(e => e.timestamp < params[0]).length };
        }
        return { cnt: events.length };
      }
      return undefined;
    },
  };
}

// ===========================================================================
// TypedEventBus Tests
// ===========================================================================
describe('TypedEventBus', () => {
  let bus: EventBus;
  let typed: TypedEventBus;

  beforeEach(() => {
    bus = new EventBus();
    typed = new TypedEventBus(bus);
  });

  it('on/emit delivers correct payload type', async () => {
    const handler = vi.fn();
    typed.on(Events.PRICE_UPDATE, handler);
    const payload = { pair: 'ETH/USDC', price: 2000, timestamp: Date.now() };
    await typed.emit(Events.PRICE_UPDATE, payload);
    expect(handler).toHaveBeenCalledWith(payload);
  });

  it('emitSync delivers payload synchronously', () => {
    const handler = vi.fn();
    typed.on(Events.TRADE_EXECUTED, handler);
    const payload = {
      id: 't1', pair: 'ETH/USDC', side: 'BUY' as const, price: 2000,
      amount: 1, valueUSD: 2000, strategy: 'test', txHash: '0xabc',
    };
    typed.emitSync(Events.TRADE_EXECUTED, payload);
    expect(handler).toHaveBeenCalledWith(payload);
  });

  it('once fires handler only once', async () => {
    const handler = vi.fn();
    typed.once(Events.ENGINE_STARTED, handler);
    await typed.emit(Events.ENGINE_STARTED, { timestamp: 1 });
    await typed.emit(Events.ENGINE_STARTED, { timestamp: 2 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ timestamp: 1 });
  });

  it('traceId is attached to payload on emit', async () => {
    const handler = vi.fn();
    typed.on(Events.PRICE_UPDATE, handler);
    const payload = { pair: 'BTC/USDC', price: 50000, timestamp: Date.now() };
    await typed.emit(Events.PRICE_UPDATE, payload, 'trace-123');
    expect(handler).toHaveBeenCalledTimes(1);
    const received = handler.mock.calls[0][0];
    expect(received.__traceId).toBe('trace-123');
  });

  it('traceId is attached to payload on emitSync', () => {
    const handler = vi.fn();
    typed.on(Events.ENGINE_STOPPED, handler);
    const payload = { timestamp: Date.now(), reason: 'shutdown' };
    typed.emitSync(Events.ENGINE_STOPPED, payload, 'trace-456');
    const received = handler.mock.calls[0][0];
    expect(received.__traceId).toBe('trace-456');
  });

  it('removeAll removes handlers for a specific event', async () => {
    const h1 = vi.fn();
    const h2 = vi.fn();
    typed.on(Events.PRICE_UPDATE, h1);
    typed.on(Events.RISK_ALERT, h2);
    typed.removeAll(Events.PRICE_UPDATE);
    await typed.emit(Events.PRICE_UPDATE, { pair: 'X', price: 1, timestamp: 1 });
    await typed.emit(Events.RISK_ALERT, { type: 'drawdown', message: 'alert' });
    expect(h1).not.toHaveBeenCalled();
    expect(h2).toHaveBeenCalledOnce();
  });

  it('removeAll without args clears all handlers', async () => {
    typed.on(Events.PRICE_UPDATE, vi.fn());
    typed.on(Events.RISK_ALERT, vi.fn());
    typed.removeAll();
    expect(typed.listenerCount(Events.PRICE_UPDATE)).toBe(0);
    expect(typed.listenerCount(Events.RISK_ALERT)).toBe(0);
  });

  it('listenerCount returns correct count', () => {
    expect(typed.listenerCount(Events.SIGNAL_GENERATED)).toBe(0);
    typed.on(Events.SIGNAL_GENERATED, vi.fn());
    typed.on(Events.SIGNAL_GENERATED, vi.fn());
    expect(typed.listenerCount(Events.SIGNAL_GENERATED)).toBe(2);
  });

  it('getInnerBus returns underlying EventBus', () => {
    expect(typed.getInnerBus()).toBe(bus);
  });
});

// ===========================================================================
// EventStore Tests
// ===========================================================================
describe('EventStore', () => {
  let db: RawDatabase;
  let store: EventStore;

  beforeEach(() => {
    db = createMockDb();
    store = new EventStore(db);
  });

  it('append stores event and returns StoredEvent', () => {
    const result = store.append('price:update', { pair: 'ETH/USDC', price: 2000 });
    expect(result.type).toBe('price:update');
    expect(result.payload).toEqual({ pair: 'ETH/USDC', price: 2000 });
    expect(result.sequence).toBe(1);
    expect(result.traceId).toBeNull();
    expect(result.timestamp).toBeGreaterThan(0);
  });

  it('append with traceId stores it correctly', () => {
    const result = store.append('trade:executed', { id: 't1' }, 'trace-abc');
    expect(result.traceId).toBe('trace-abc');
  });

  it('sequence auto-increments across appends', () => {
    const e1 = store.append('a', { v: 1 });
    const e2 = store.append('b', { v: 2 });
    const e3 = store.append('c', { v: 3 });
    expect(e1.sequence).toBe(1);
    expect(e2.sequence).toBe(2);
    expect(e3.sequence).toBe(3);
  });

  it('query by type filter', () => {
    store.append('price:update', { pair: 'ETH' });
    store.append('trade:executed', { id: 't1' });
    store.append('price:update', { pair: 'BTC' });
    const results = store.query({ type: 'price:update' });
    expect(results).toHaveLength(2);
    expect(results.every(e => e.type === 'price:update')).toBe(true);
  });

  it('query by time range (since/until)', () => {
    // Manually control timestamps via Date.now mock
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    now = 1000;
    store.append('a', { v: 1 });
    now = 2000;
    store.append('b', { v: 2 });
    now = 3000;
    store.append('c', { v: 3 });

    vi.restoreAllMocks();

    const results = store.query({ since: 1500, until: 2500 });
    expect(results).toHaveLength(1);
    expect(results[0].payload.v).toBe(2);
  });

  it('query by traceId', () => {
    store.append('a', { v: 1 }, 'trace-1');
    store.append('b', { v: 2 }, 'trace-2');
    store.append('c', { v: 3 }, 'trace-1');
    const results = store.query({ traceId: 'trace-1' });
    expect(results).toHaveLength(2);
    expect(results.every(e => e.traceId === 'trace-1')).toBe(true);
  });

  it('query with limit and offset', () => {
    for (let i = 0; i < 10; i++) {
      store.append('event', { i });
    }
    const page1 = store.query({ limit: 3, offset: 0 });
    const page2 = store.query({ limit: 3, offset: 3 });
    expect(page1).toHaveLength(3);
    expect(page2).toHaveLength(3);
    expect(page1[0].payload.i).toBe(0);
    expect(page2[0].payload.i).toBe(3);
  });

  it('getByTraceId returns all events for a trace', () => {
    store.append('x', { v: 1 }, 'trace-X');
    store.append('y', { v: 2 });
    store.append('z', { v: 3 }, 'trace-X');
    const results = store.getByTraceId('trace-X');
    expect(results).toHaveLength(2);
  });

  it('getSequenceRange returns correct range', () => {
    store.append('a', { v: 1 });
    store.append('b', { v: 2 });
    store.append('c', { v: 3 });
    store.append('d', { v: 4 });
    const range = store.getSequenceRange(2, 3);
    expect(range).toHaveLength(2);
    expect(range[0].payload.v).toBe(2);
    expect(range[1].payload.v).toBe(3);
  });

  it('count returns total event count', () => {
    expect(store.count()).toBe(0);
    store.append('a', {});
    store.append('b', {});
    store.append('a', {});
    expect(store.count()).toBe(3);
  });

  it('count with type filter returns filtered count', () => {
    store.append('a', {});
    store.append('b', {});
    store.append('a', {});
    expect(store.count('a')).toBe(2);
    expect(store.count('b')).toBe(1);
    expect(store.count('c')).toBe(0);
  });

  it('purge removes old events and returns deleted count', () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    now = 1000;
    store.append('old', { v: 1 });
    now = 2000;
    store.append('mid', { v: 2 });
    now = 3000;
    store.append('new', { v: 3 });

    vi.restoreAllMocks();

    const deleted = store.purge(2500);
    expect(deleted).toBe(2);
    // After purge, only the newer event remains
    expect(store.count()).toBe(1);
  });

  it('subscribe auto-persists events from EventBus', async () => {
    const bus = new EventBus();
    const unsub = store.subscribe(bus, [Events.PRICE_UPDATE, Events.TRADE_EXECUTED]);

    await bus.emit(Events.PRICE_UPDATE, { pair: 'ETH/USDC', price: 2000, timestamp: 1 });
    await bus.emit(Events.TRADE_EXECUTED, { id: 't1', pair: 'ETH/USDC' });

    expect(store.count()).toBe(2);
    const events = store.query({});
    expect(events[0].type).toBe(Events.PRICE_UPDATE);
    expect(events[1].type).toBe(Events.TRADE_EXECUTED);

    unsub();
  });

  it('subscribe strips __traceId from stored payload', async () => {
    const bus = new EventBus();
    store.subscribe(bus, [Events.PRICE_UPDATE]);

    await bus.emit(Events.PRICE_UPDATE, {
      pair: 'ETH/USDC', price: 2000, timestamp: 1, __traceId: 'trace-789',
    });

    const events = store.query({});
    expect(events).toHaveLength(1);
    expect(events[0].traceId).toBe('trace-789');
    expect(events[0].payload.__traceId).toBeUndefined();
  });

  it('subscribe throws without eventTypes', () => {
    const bus = new EventBus();
    expect(() => store.subscribe(bus)).toThrow('EventStore.subscribe() requires explicit eventTypes array');
  });

  it('subscribe unsubscribe stops persisting', async () => {
    const bus = new EventBus();
    const unsub = store.subscribe(bus, [Events.PRICE_UPDATE]);

    await bus.emit(Events.PRICE_UPDATE, { pair: 'X', price: 1, timestamp: 1 });
    expect(store.count()).toBe(1);

    unsub();

    await bus.emit(Events.PRICE_UPDATE, { pair: 'Y', price: 2, timestamp: 2 });
    expect(store.count()).toBe(1);
  });

  it('getLastSequence returns current sequence number', () => {
    expect(store.getLastSequence()).toBe(0);
    store.append('a', {});
    store.append('b', {});
    expect(store.getLastSequence()).toBe(2);
  });

  it('initializes sequence from existing DB data', () => {
    // Prepopulate the mock DB by appending some events
    store.append('a', {});
    store.append('b', {});
    store.append('c', {});
    expect(store.getLastSequence()).toBe(3);

    // Create a new EventStore pointing at the same DB
    const store2 = new EventStore(db);
    expect(store2.getLastSequence()).toBe(3);
  });
});

// ===========================================================================
// EventReplayer Tests
// ===========================================================================
describe('EventReplayer', () => {
  let db: RawDatabase;
  let store: EventStore;
  let bus: EventBus;
  let replayer: EventReplayer;

  beforeEach(() => {
    db = createMockDb();
    store = new EventStore(db);
    bus = new EventBus();
    replayer = new EventReplayer(store, bus);
  });

  it('replays all events back to EventBus', async () => {
    store.append('price:update', { pair: 'ETH', price: 2000 });
    store.append('trade:executed', { id: 't1' });

    const received: any[] = [];
    bus.on('price:update', (p) => { received.push({ type: 'price:update', ...p }); });
    bus.on('trade:executed', (p) => { received.push({ type: 'trade:executed', ...p }); });

    const count = await replayer.replay();
    expect(count).toBe(2);
    expect(received).toHaveLength(2);
    expect(received[0].type).toBe('price:update');
    expect(received[1].type).toBe('trade:executed');
  });

  it('replay with filter only replays specified types', async () => {
    store.append('price:update', { pair: 'ETH' });
    store.append('trade:executed', { id: 't1' });
    store.append('price:update', { pair: 'BTC' });

    const received: any[] = [];
    bus.on('price:update', (p) => { received.push(p); });
    bus.on('trade:executed', (p) => { received.push(p); });

    const count = await replayer.replay({ filter: ['price:update'] });
    expect(count).toBe(2);
    expect(received).toHaveLength(2);
    expect(received[0].pair).toBe('ETH');
    expect(received[1].pair).toBe('BTC');
  });

  it('replay with speed = 0 (instant) completes immediately', async () => {
    store.append('a', { v: 1 });
    store.append('b', { v: 2 });

    const start = Date.now();
    const count = await replayer.replay({ speed: 0 });
    const elapsed = Date.now() - start;

    expect(count).toBe(2);
    // Should be nearly instant — less than 100ms
    expect(elapsed).toBeLessThan(100);
  });

  it('replay returns count of replayed events', async () => {
    store.append('x', { v: 1 });
    store.append('y', { v: 2 });
    store.append('z', { v: 3 });

    const count = await replayer.replay();
    expect(count).toBe(3);
  });

  it('replay with empty store returns 0', async () => {
    const count = await replayer.replay();
    expect(count).toBe(0);
  });

  it('stop aborts replay mid-stream', async () => {
    // Insert many events
    for (let i = 0; i < 50; i++) {
      store.append('event', { i });
    }

    let replayedCount = 0;
    bus.on('event', () => {
      replayedCount++;
      if (replayedCount === 5) {
        replayer.stop();
      }
    });

    const count = await replayer.replay();
    // Should have stopped early — at most 6 (the stop is checked BEFORE the next emit)
    expect(count).toBeLessThanOrEqual(6);
    expect(count).toBeGreaterThanOrEqual(5);
  });

  it('replay with time range filters events', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    now = 1000;
    store.append('a', { v: 1 });
    now = 2000;
    store.append('b', { v: 2 });
    now = 3000;
    store.append('c', { v: 3 });

    vi.restoreAllMocks();

    const received: any[] = [];
    bus.on('b', (p) => { received.push(p); });

    const count = await replayer.replay({ since: 1500, until: 2500 });
    expect(count).toBe(1);
    expect(received).toHaveLength(1);
    expect(received[0].v).toBe(2);
  });
});
