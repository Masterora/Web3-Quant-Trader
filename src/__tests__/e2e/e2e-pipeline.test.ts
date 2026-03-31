import { describe, it, expect, vi, beforeEach } from 'vitest';
import { E2ETestHarness } from './test-harness';
import { MockExchangeAdapter } from './mock-exchange';
import { ScenarioBuilder, resetSeed } from './scenario-builder';
import { Events } from '../../core/events';

vi.mock('../../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

describe('E2E Pipeline', () => {
  let harness: E2ETestHarness;

  beforeEach(() => {
    harness = new E2ETestHarness();
    resetSeed();
  });

  it('price update flows through event bus', async () => {
    await harness.emitPrice('ETH/USDT', 2500);

    const updates = harness.getPriceUpdates();
    expect(updates).toHaveLength(1);
    expect(updates[0].pair).toBe('ETH/USDT');
    expect(updates[0].price).toBe(2500);
    expect(updates[0].timestamp).toBeGreaterThan(0);
  });

  it('signal is stored in event store', async () => {
    await harness.emitSignal({
      pair: 'BTC/USDT',
      signal: 'BUY',
      confidence: 0.85,
      strategy: 'momentum',
    });

    const signals = harness.getSignals();
    expect(signals).toHaveLength(1);
    expect(signals[0].pair).toBe('BTC/USDT');
    expect(signals[0].signal).toBe('BUY');
    expect(signals[0].strength).toBe(0.85);

    // Also stored in event store
    const storedCount = harness.getEventCount(Events.SIGNAL_GENERATED);
    expect(storedCount).toBe(1);
  });

  it('trade execution is recorded', async () => {
    await harness.emitTrade({
      pair: 'ETH/USDT',
      side: 'BUY',
      price: 2500,
      amount: 1.5,
      strategy: 'mean-reversion',
    });

    const trades = harness.getTrades();
    expect(trades).toHaveLength(1);
    expect(trades[0].pair).toBe('ETH/USDT');
    expect(trades[0].side).toBe('BUY');
    expect(trades[0].price).toBe(2500);
    expect(trades[0].amount).toBe(1.5);
    expect(trades[0].valueUSD).toBe(3750);
    expect(trades[0].id).toBeDefined();
    expect(trades[0].txHash).toBeDefined();
  });

  it('multiple price updates are collected', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitPrice('ETH/USDT', 2510);
    await harness.emitPrice('ETH/USDT', 2520);
    await harness.emitPrice('BTC/USDT', 65000);

    const updates = harness.getPriceUpdates();
    expect(updates).toHaveLength(4);
    expect(updates[0].price).toBe(2500);
    expect(updates[1].price).toBe(2510);
    expect(updates[2].price).toBe(2520);
    expect(updates[3].pair).toBe('BTC/USDT');
  });

  it('event store captures all event types', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.9, strategy: 'test' });
    await harness.emitTrade({ pair: 'ETH/USDT', side: 'BUY', price: 2500, amount: 1, strategy: 'test' });
    await harness.emitRiskAlert({ type: 'drawdown', message: 'Drawdown exceeded 5%' });

    const totalEvents = harness.getEventCount();
    expect(totalEvents).toBe(4);

    expect(harness.getEventCount(Events.PRICE_UPDATE)).toBe(1);
    expect(harness.getEventCount(Events.SIGNAL_GENERATED)).toBe(1);
    expect(harness.getEventCount(Events.TRADE_EXECUTED)).toBe(1);
    expect(harness.getEventCount(Events.RISK_ALERT)).toBe(1);
  });

  it('mock exchange: BUY order updates balances', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 10000, ETH: 0 },
    });

    const result = await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'BUY',
      amount: 2,
      price: 2500,
    });

    expect(result.status).toBe('filled');
    expect(result.filledAmount).toBe(2);
    expect(result.filledPrice).toBe(2500);

    const balances = exchange.getBalances();
    expect(balances.ETH).toBe(2);
    expect(balances.USDT).toBe(10000 - 2 * 2500);
  });

  it('mock exchange: SELL order updates balances', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 0, ETH: 5 },
    });

    const result = await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'SELL',
      amount: 2,
      price: 2500,
    });

    expect(result.status).toBe('filled');
    expect(result.filledAmount).toBe(2);

    const balances = exchange.getBalances();
    expect(balances.ETH).toBe(3);
    expect(balances.USDT).toBe(2 * 2500);
  });

  it('mock exchange: slippage affects fill price', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 100000, ETH: 10 },
      slippageBps: 50, // 0.5% slippage
    });

    // BUY: slippage increases price
    const buyResult = await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'BUY',
      amount: 1,
      price: 2500,
    });
    expect(buyResult.filledPrice).toBeCloseTo(2500 * 1.005, 2);

    // SELL: slippage decreases price
    const sellResult = await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'SELL',
      amount: 1,
      price: 2500,
    });
    expect(sellResult.filledPrice).toBeCloseTo(2500 * 0.995, 2);
  });

  it('mock exchange: failure rate causes some orders to fail', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 100000 },
      failureRate: 1.0, // 100% failure rate
    });

    const result = await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'BUY',
      amount: 1,
      price: 2500,
    });

    expect(result.status).toBe('failed');
    expect(result.filledAmount).toBe(0);
    expect(result.filledPrice).toBe(0);

    // Balances should not change on failure
    const balances = exchange.getBalances();
    expect(balances.USDT).toBe(100000);
    expect(balances.ETH).toBeUndefined();
  });

  it('full flow: price -> signal -> trade -> stored events', async () => {
    // 1. Price update
    await harness.emitPrice('ETH/USDT', 2500);

    // 2. Signal generated based on price
    await harness.emitSignal({
      pair: 'ETH/USDT',
      signal: 'BUY',
      confidence: 0.9,
      strategy: 'momentum',
    });

    // 3. Execute trade on mock exchange
    const tradeResult = await harness.exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'BUY',
      amount: 1,
      price: 2500,
    });

    // 4. Emit trade executed event
    await harness.emitTrade({
      pair: 'ETH/USDT',
      side: 'BUY',
      price: tradeResult.filledPrice,
      amount: tradeResult.filledAmount,
      strategy: 'momentum',
    });

    // Verify full pipeline
    expect(harness.getPriceUpdates()).toHaveLength(1);
    expect(harness.getSignals()).toHaveLength(1);
    expect(harness.getTrades()).toHaveLength(1);
    expect(harness.getEventCount()).toBe(3); // price + signal + trade
  });

  it('event store query by type returns correct events', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitPrice('BTC/USDT', 65000);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.8, strategy: 'test' });
    await harness.emitTrade({ pair: 'ETH/USDT', side: 'BUY', price: 2500, amount: 1, strategy: 'test' });

    const priceEvents = harness.eventStore.query({ type: Events.PRICE_UPDATE });
    expect(priceEvents).toHaveLength(2);
    expect(priceEvents[0].payload.pair).toBe('ETH/USDT');
    expect(priceEvents[1].payload.pair).toBe('BTC/USDT');

    const signalEvents = harness.eventStore.query({ type: Events.SIGNAL_GENERATED });
    expect(signalEvents).toHaveLength(1);

    const tradeEvents = harness.eventStore.query({ type: Events.TRADE_EXECUTED });
    expect(tradeEvents).toHaveLength(1);
  });

  it('event store query by time range works', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    now = 1000;
    await harness.emitPrice('ETH/USDT', 2500);
    now = 2000;
    await harness.emitPrice('ETH/USDT', 2510);
    now = 3000;
    await harness.emitPrice('ETH/USDT', 2520);

    vi.restoreAllMocks();

    const rangeEvents = harness.eventStore.query({ since: 1500, until: 2500 });
    expect(rangeEvents).toHaveLength(1);
    expect(rangeEvents[0].payload.price).toBe(2510);
  });

  it('harness reset clears collected events', async () => {
    await harness.emitPrice('ETH/USDT', 2500);
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.9, strategy: 'test' });
    await harness.emitTrade({ pair: 'ETH/USDT', side: 'BUY', price: 2500, amount: 1, strategy: 'test' });
    await harness.emitRiskAlert({ type: 'drawdown', message: 'test alert' });

    expect(harness.getPriceUpdates()).toHaveLength(1);
    expect(harness.getSignals()).toHaveLength(1);
    expect(harness.getTrades()).toHaveLength(1);
    expect(harness.getRiskAlerts()).toHaveLength(1);

    harness.reset();

    expect(harness.getPriceUpdates()).toHaveLength(0);
    expect(harness.getSignals()).toHaveLength(0);
    expect(harness.getTrades()).toHaveLength(0);
    expect(harness.getRiskAlerts()).toHaveLength(0);

    // Event store still has the events (reset only clears collected, not stored)
    expect(harness.getEventCount()).toBe(4);
  });

  it('multiple strategies can emit signals for same pair', async () => {
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'BUY', confidence: 0.8, strategy: 'momentum' });
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'SELL', confidence: 0.6, strategy: 'mean-reversion' });
    await harness.emitSignal({ pair: 'ETH/USDT', signal: 'HOLD', confidence: 0.5, strategy: 'breakout' });

    const signals = harness.getSignals();
    expect(signals).toHaveLength(3);
    expect(signals[0].strategy).toBe('momentum');
    expect(signals[0].signal).toBe('BUY');
    expect(signals[1].strategy).toBe('mean-reversion');
    expect(signals[1].signal).toBe('SELL');
    expect(signals[2].strategy).toBe('breakout');
    expect(signals[2].signal).toBe('HOLD');

    // All persisted
    expect(harness.getEventCount(Events.SIGNAL_GENERATED)).toBe(3);
  });

  it('scenario builder: uptrend generates increasing prices', () => {
    resetSeed(42);
    const candles = ScenarioBuilder.uptrend({
      startPrice: 100,
      candles: 20,
      dailyReturn: 0.02,
      volatility: 0.001,
    });

    expect(candles).toHaveLength(20);

    // Overall trend should be upward: last price > first price
    expect(candles[candles.length - 1].close).toBeGreaterThan(candles[0].close);

    // Each candle should have valid OHLCV structure
    for (const candle of candles) {
      expect(candle.high).toBeGreaterThanOrEqual(candle.close);
      expect(candle.low).toBeLessThanOrEqual(candle.close);
      expect(candle.volume).toBeGreaterThan(0);
      expect(candle.timestamp).toBeGreaterThan(0);
    }
  });
});
