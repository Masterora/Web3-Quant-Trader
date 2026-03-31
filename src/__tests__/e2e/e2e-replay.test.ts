import { describe, it, expect, vi, beforeEach } from 'vitest';
import { E2ETestHarness, createMockDb } from './test-harness';
import { EventStore } from '../../core/event-store';
import { EventBus } from '../../core/event-bus';
import { EventReplayer } from '../../core/event-replay';
import { Events } from '../../core/events';

vi.mock('../../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

describe('E2E Event Replay', () => {
  let harness: E2ETestHarness;

  beforeEach(() => {
    harness = new E2ETestHarness();
  });

  it('replay all events from event store', async () => {
    // Store some events
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.9, strategy: 'test' });
    await harness.emitTrade({ pair: 'ETH/USDT', side: 'BUY', price: 2500, amount: 1, strategy: 'test' });

    // Create a fresh bus for replay to capture replayed events
    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    const replayed: any[] = [];
    replayBus.on(Events.PRICE_UPDATE, (p) => { replayed.push({ type: Events.PRICE_UPDATE, ...p }); });
    replayBus.on(Events.SIGNAL_GENERATED, (p) => { replayed.push({ type: Events.SIGNAL_GENERATED, ...p }); });
    replayBus.on(Events.TRADE_EXECUTED, (p) => { replayed.push({ type: Events.TRADE_EXECUTED, ...p }); });

    const count = await replayer.replay();
    expect(count).toBe(3);
    expect(replayed).toHaveLength(3);
  });

  it('replay filtered by type', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitPrice('BTC/USDT', 65000);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.8, strategy: 'test' });
    await harness.emitTrade({ pair: 'ETH/USDT', side: 'BUY', price: 2500, amount: 1, strategy: 'test' });

    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    const prices: any[] = [];
    replayBus.on(Events.PRICE_UPDATE, (p) => { prices.push(p); });

    const count = await replayer.replay({ filter: [Events.PRICE_UPDATE] });
    expect(count).toBe(2);
    expect(prices).toHaveLength(2);
    expect(prices[0].pair).toBe('ETH/USDT');
    expect(prices[1].pair).toBe('BTC/USDT');
  });

  it('replay with time range', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    now = 1000;
    await harness.emitPrice('ETH/USDT', 2500);
    now = 2000;
    await harness.emitPrice('ETH/USDT', 2510);
    now = 3000;
    await harness.emitPrice('ETH/USDT', 2520);

    vi.restoreAllMocks();

    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    const replayed: any[] = [];
    replayBus.on(Events.PRICE_UPDATE, (p) => { replayed.push(p); });

    const count = await replayer.replay({ since: 1500, until: 2500 });
    expect(count).toBe(1);
    expect(replayed).toHaveLength(1);
    expect(replayed[0].price).toBe(2510);
  });

  it('replay determinism: same events replayed', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.9, strategy: 'momentum' });

    // First replay
    const bus1 = new EventBus();
    const replayer1 = new EventReplayer(harness.eventStore, bus1);
    const replay1: any[] = [];
    bus1.on(Events.PRICE_UPDATE, (p) => { replay1.push(p); });
    bus1.on(Events.SIGNAL_GENERATED, (p) => { replay1.push(p); });
    await replayer1.replay();

    // Second replay
    const bus2 = new EventBus();
    const replayer2 = new EventReplayer(harness.eventStore, bus2);
    const replay2: any[] = [];
    bus2.on(Events.PRICE_UPDATE, (p) => { replay2.push(p); });
    bus2.on(Events.SIGNAL_GENERATED, (p) => { replay2.push(p); });
    await replayer2.replay();

    // Both replays should yield the same payloads
    expect(replay1).toHaveLength(replay2.length);
    for (let i = 0; i < replay1.length; i++) {
      expect(replay1[i]).toEqual(replay2[i]);
    }
  });

  it('replay count matches stored events', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitPrice('BTC/USDT', 65000);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'SELL', confidence: 0.7, strategy: 'test' });
    await harness.emitRiskAlert({ type: 'drawdown', message: 'test' });

    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    const count = await replayer.replay();
    expect(count).toBe(harness.getEventCount());
  });

  it('replay empty store returns 0', async () => {
    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    const count = await replayer.replay();
    expect(count).toBe(0);
  });

  it('events can be stored then queried then replayed', async () => {
    // Store
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitTrade({ pair: 'ETH/USDT', side: 'BUY', price: 2500, amount: 1, strategy: 'test' });
    await harness.emitRiskAlert({ type: 'stop_loss', message: 'Stop triggered' });

    // Query
    const allEvents = harness.eventStore.query({ limit: 100 });
    expect(allEvents).toHaveLength(3);
    expect(allEvents[0].type).toBe(Events.PRICE_UPDATE);
    expect(allEvents[1].type).toBe(Events.TRADE_EXECUTED);
    expect(allEvents[2].type).toBe(Events.RISK_ALERT);

    // Replay
    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);
    const replayed: any[] = [];
    replayBus.on(Events.PRICE_UPDATE, (p) => { replayed.push({ type: Events.PRICE_UPDATE, payload: p }); });
    replayBus.on(Events.TRADE_EXECUTED, (p) => { replayed.push({ type: Events.TRADE_EXECUTED, payload: p }); });
    replayBus.on(Events.RISK_ALERT, (p) => { replayed.push({ type: Events.RISK_ALERT, payload: p }); });

    const count = await replayer.replay();
    expect(count).toBe(3);
    expect(replayed).toHaveLength(3);
  });

  it('event sequence preserved across store/replay', async () => {
    // Store events with known payloads
    await harness.emitPrice('ETH/USDT', 100);
    await harness.emitPrice('ETH/USDT', 200);
    await harness.emitPrice('ETH/USDT', 300);

    // Replay and collect in order
    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);
    const replayedPrices: number[] = [];
    replayBus.on(Events.PRICE_UPDATE, (p) => { replayedPrices.push(p.price); });

    await replayer.replay();

    // Sequence must be preserved
    expect(replayedPrices).toEqual([100, 200, 300]);
  });

  it('replayed events trigger bus handlers', async () => {
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.95, strategy: 'alpha' });

    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    const handler = vi.fn();
    replayBus.on(Events.SIGNAL_GENERATED, handler);

    await replayer.replay();

    expect(handler).toHaveBeenCalledTimes(1);
    const call = handler.mock.calls[0][0];
    expect(call.pair).toBe('ETH/USDT');
    expect(call.signal).toBe('BUY');
    expect(call.strength).toBe(0.95);
    expect(call.strategy).toBe('alpha');
  });

  it('stop aborts replay mid-stream', async () => {
    // Store many events
    for (let i = 0; i < 50; i++) {
      await harness.emitPrice('ETH/USDT', 2500 + i);
    }

    const replayBus = new EventBus();
    const replayer = new EventReplayer(harness.eventStore, replayBus);

    let replayedCount = 0;
    replayBus.on(Events.PRICE_UPDATE, () => {
      replayedCount++;
      if (replayedCount === 5) {
        replayer.stop();
      }
    });

    const count = await replayer.replay();

    // Should have stopped early
    expect(count).toBeLessThanOrEqual(6);
    expect(count).toBeGreaterThanOrEqual(5);
  });
});
