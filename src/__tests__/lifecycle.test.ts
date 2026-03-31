import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---- Logger mock (hoisted) ----
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import { GracefulShutdown } from '../process/lifecycle';
import { Heartbeat } from '../process/heartbeat';
import { StateCheckpoint, type CheckpointData } from '../process/state-checkpoint';

// =============================================================================
// GracefulShutdown
// =============================================================================
describe('GracefulShutdown', () => {
  let gs: GracefulShutdown;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    gs = new GracefulShutdown();
    // Prevent the real process.exit from killing the test runner
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {}) as any);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('runs handlers in ascending priority order', async () => {
    const order: string[] = [];

    gs.register('third', async () => { order.push('third'); }, 30);
    gs.register('first', async () => { order.push('first'); }, 10);
    gs.register('second', async () => { order.push('second'); }, 20);

    await gs.shutdown('test');

    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('uses default priority 100 when not specified', async () => {
    const order: string[] = [];

    gs.register('default', async () => { order.push('default'); });
    gs.register('early', async () => { order.push('early'); }, 1);

    await gs.shutdown('test');

    expect(order).toEqual(['early', 'default']);
  });

  it('skips failed handlers and continues with remaining ones', async () => {
    const order: string[] = [];

    gs.register('ok-first', async () => { order.push('ok-first'); }, 10);
    gs.register('fail', async () => { throw new Error('boom'); }, 20);
    gs.register('ok-last', async () => { order.push('ok-last'); }, 30);

    await gs.shutdown('test');

    expect(order).toEqual(['ok-first', 'ok-last']);
  });

  it('isInProgress() returns false initially and true during shutdown', async () => {
    expect(gs.isInProgress()).toBe(false);

    // Register a handler that checks isInProgress while running
    let duringShutdown = false;
    gs.register('check', async () => {
      duringShutdown = gs.isInProgress();
    }, 10);

    await gs.shutdown('test');

    expect(duringShutdown).toBe(true);
    expect(gs.isInProgress()).toBe(true);
  });

  it('only runs shutdown once even if called multiple times', async () => {
    let callCount = 0;
    gs.register('counter', async () => { callCount++; }, 10);

    // Call shutdown twice concurrently
    await Promise.all([gs.shutdown('first'), gs.shutdown('second')]);

    expect(callCount).toBe(1);
  });

  it('calls process.exit(0) after all handlers complete', async () => {
    gs.register('noop', async () => {}, 10);
    await gs.shutdown('test');

    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});

// =============================================================================
// Heartbeat
// =============================================================================
describe('Heartbeat', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('beat() updates lastBeat and resets watchdog', () => {
    const onStale = vi.fn();
    const hb = new Heartbeat(onStale, { watchdogTimeout: 500, intervalMs: 100 });

    hb.start();

    // Advance almost to watchdog timeout
    vi.advanceTimersByTime(400);
    expect(onStale).not.toHaveBeenCalled();

    // Beat resets the watchdog
    hb.beat();

    // Advance another 400ms (total 800ms from start but only 400ms since beat)
    vi.advanceTimersByTime(400);
    expect(onStale).not.toHaveBeenCalled();

    hb.stop();
  });

  it('calls onStale when no beat arrives within watchdogTimeout', () => {
    const onStale = vi.fn();
    const hb = new Heartbeat(onStale, { watchdogTimeout: 500, intervalMs: 10000 });

    // Stop the automatic interval beating so only the initial beat counts
    hb.start();

    // Clear the interval so no auto-beats happen
    // We need to advance past watchdog timeout without any beats
    // The start() sets lastBeat and starts a watchdog timeout of 500ms
    // The interval is 10000ms so it won't fire in time to save us

    vi.advanceTimersByTime(600);
    expect(onStale).toHaveBeenCalledTimes(1);

    hb.stop();
  });

  it('does not call onStale if beat() is called regularly', () => {
    const onStale = vi.fn();
    const hb = new Heartbeat(onStale, { watchdogTimeout: 500, intervalMs: 200 });

    hb.start();

    // The interval fires every 200ms which calls beat(), resetting the 500ms watchdog
    vi.advanceTimersByTime(1500);
    expect(onStale).not.toHaveBeenCalled();

    hb.stop();
  });

  it('getStatus() returns correct health info', () => {
    const hb = new Heartbeat(undefined, { watchdogTimeout: 1000, intervalMs: 100 });

    hb.start();

    const status = hb.getStatus();
    expect(status.lastBeat).toBeGreaterThan(0);
    expect(status.isHealthy).toBe(true);
    expect(status.uptimeMs).toBeGreaterThanOrEqual(0);

    hb.stop();
  });

  it('getStatus() shows unhealthy when stale', () => {
    const hb = new Heartbeat(undefined, { watchdogTimeout: 500, intervalMs: 10000 });

    hb.start();

    // Advance past the watchdog timeout
    vi.advanceTimersByTime(600);

    const status = hb.getStatus();
    expect(status.isHealthy).toBe(false);

    hb.stop();
  });

  it('stop() clears all timers', () => {
    const onStale = vi.fn();
    const hb = new Heartbeat(onStale, { watchdogTimeout: 500, intervalMs: 100 });

    hb.start();
    hb.stop();

    // Advance well past all timeouts
    vi.advanceTimersByTime(10000);
    expect(onStale).not.toHaveBeenCalled();
  });
});

// =============================================================================
// StateCheckpoint
// =============================================================================
describe('StateCheckpoint', () => {
  // In-memory mock that mimics SqliteAdapter's run/queryOne methods
  function createMockDb() {
    const store = new Map<string, { value_json: string; updated_at: number }>();

    return {
      // IDatabase interface methods (only the ones we need)
      transaction: vi.fn((fn: () => void) => fn()),
      saveToDisk: vi.fn(),
      saveRiskState: vi.fn(),
      loadRiskState: vi.fn(() => null),

      // Internal methods accessed via `as any` cast in StateCheckpoint
      run: vi.fn((sql: string, params?: any[]) => {
        if (sql.includes('INSERT OR REPLACE INTO checkpoints')) {
          const key = params![0] as string;
          store.set(key, { value_json: params![1] as string, updated_at: params![2] as number });
        } else if (sql.includes('DELETE FROM checkpoints')) {
          const key = params![0] as string;
          store.delete(key);
        }
      }),
      queryOne: vi.fn((sql: string, params?: any[]) => {
        if (sql.includes('SELECT value_json FROM checkpoints')) {
          const key = params![0] as string;
          const entry = store.get(key);
          return entry ? { value_json: entry.value_json } : null;
        }
        return null;
      }),

      // Expose store for assertions
      _store: store,
    };
  }

  const sampleCheckpoint: CheckpointData = {
    timestamp: 1700000000000,
    loopCount: 42,
    lastProcessedPairs: ['BTC/USDT', 'ETH/USDT'],
    lastSignals: {
      'BTC/USDT': { signal: 'BUY', strength: 0.85, timestamp: 1700000000000 },
    },
    engineState: 'running',
  };

  it('save/load round-trip preserves data', async () => {
    const db = createMockDb();
    const cp = new StateCheckpoint(db as any);

    await cp.save(sampleCheckpoint);

    const loaded = await cp.load();
    expect(loaded).toEqual(sampleCheckpoint);
  });

  it('load returns null when no checkpoint exists', async () => {
    const db = createMockDb();
    const cp = new StateCheckpoint(db as any);

    const loaded = await cp.load();
    expect(loaded).toBeNull();
  });

  it('clear removes checkpoint data', async () => {
    const db = createMockDb();
    const cp = new StateCheckpoint(db as any);

    await cp.save(sampleCheckpoint);
    expect(await cp.load()).not.toBeNull();

    await cp.clear();
    expect(await cp.load()).toBeNull();
  });

  it('save overwrites previous checkpoint', async () => {
    const db = createMockDb();
    const cp = new StateCheckpoint(db as any);

    await cp.save(sampleCheckpoint);

    const updated: CheckpointData = {
      ...sampleCheckpoint,
      loopCount: 100,
      engineState: 'stopped',
    };
    await cp.save(updated);

    const loaded = await cp.load();
    expect(loaded?.loopCount).toBe(100);
    expect(loaded?.engineState).toBe('stopped');
  });

  it('works gracefully without a database', async () => {
    const cp = new StateCheckpoint(); // no db

    // Should not throw
    await cp.save(sampleCheckpoint);
    const loaded = await cp.load();
    expect(loaded).toBeNull();
    await cp.clear(); // no-op
  });

  it('ensureTable does not throw', () => {
    const db = createMockDb();
    const cp = new StateCheckpoint(db as any);

    expect(() => cp.ensureTable()).not.toThrow();
    expect(db.transaction).toHaveBeenCalled();
  });
});
