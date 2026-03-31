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

describe('E2E Risk Scenarios', () => {
  let harness: E2ETestHarness;

  beforeEach(() => {
    harness = new E2ETestHarness();
    resetSeed();
  });

  it('stop-loss: risk alert emitted on large loss', async () => {
    await harness.emitRiskAlert({
      type: 'stop_loss',
      message: 'ETH/USDT position hit stop-loss at -5.2%',
    });

    const alerts = harness.getRiskAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].type).toBe('stop_loss');
    expect(alerts[0].message).toContain('stop-loss');
    expect(alerts[0].timestamp).toBeGreaterThan(0);
  });

  it('drawdown: tracks cumulative drawdown', async () => {
    await harness.emitRiskAlert({
      type: 'drawdown',
      message: 'Portfolio drawdown reached 8%',
    });
    await harness.emitRiskAlert({
      type: 'drawdown',
      message: 'Portfolio drawdown reached 10%',
    });

    const alerts = harness.getRiskAlerts();
    expect(alerts).toHaveLength(2);
    expect(alerts[0].type).toBe('drawdown');
    expect(alerts[1].type).toBe('drawdown');
    expect(alerts[1].message).toContain('10%');
  });

  it('flash crash scenario: prices drop and recover', async () => {
    resetSeed(42);
    const candles = ScenarioBuilder.flashCrash({
      startPrice: 2500,
      preCandles: 5,
      crashPercent: 30,
      recoveryCandles: 5,
    });

    // Emit prices from the flash crash scenario
    for (const candle of candles) {
      await harness.emitPrice('ETH/USDT', candle.close);
    }

    const updates = harness.getPriceUpdates();
    expect(updates.length).toBe(candles.length);

    // Find the minimum price (the crash point)
    const prices = updates.map((u: any) => u.price);
    const minPrice = Math.min(...prices);
    const maxPreCrash = Math.max(...prices.slice(0, 5));

    // The crash should bring price significantly below pre-crash levels
    expect(minPrice).toBeLessThan(maxPreCrash * 0.8);
  });

  it('scenario builder: flash crash generates correct pattern', () => {
    resetSeed(42);
    const candles = ScenarioBuilder.flashCrash({
      startPrice: 1000,
      preCandles: 5,
      crashPercent: 50,
      recoveryCandles: 5,
    });

    // Total candles = preCandles + 1 (crash) + recoveryCandles
    expect(candles).toHaveLength(11);

    // The crash candle (index 5) should be significantly lower than pre-crash
    const preCrashPrice = candles[4].close;
    const crashPrice = candles[5].close;
    expect(crashPrice).toBeLessThan(preCrashPrice * 0.6);

    // Recovery candles should trend upward from crash
    const lastPrice = candles[candles.length - 1].close;
    expect(lastPrice).toBeGreaterThan(crashPrice);
  });

  it('scenario builder: downtrend generates decreasing prices', () => {
    resetSeed(42);
    const candles = ScenarioBuilder.downtrend({
      startPrice: 1000,
      candles: 20,
      dailyReturn: -0.02,
      volatility: 0.001,
    });

    expect(candles).toHaveLength(20);

    // Overall trend should be downward
    expect(candles[candles.length - 1].close).toBeLessThan(candles[0].close);

    // Each candle should have valid OHLCV structure
    for (const candle of candles) {
      expect(candle.high).toBeGreaterThanOrEqual(candle.close);
      expect(candle.low).toBeLessThanOrEqual(candle.close);
      expect(candle.volume).toBeGreaterThan(0);
    }
  });

  it('scenario builder: sideways stays within range', () => {
    resetSeed(42);
    const centerPrice = 1000;
    const range = 0.03; // 3%
    const candles = ScenarioBuilder.sideways({
      centerPrice,
      candles: 30,
      range,
      volatility: 0.002,
    });

    expect(candles).toHaveLength(30);

    // All prices should be within a reasonable band around center
    // With 3% range + 0.2% volatility, prices should stay within ~5% of center
    const tolerance = 0.06;
    for (const candle of candles) {
      const deviation = Math.abs(candle.close - centerPrice) / centerPrice;
      expect(deviation).toBeLessThan(tolerance);
    }
  });

  it('scenario builder: v-recovery generates V pattern', () => {
    resetSeed(42);
    const candles = ScenarioBuilder.vRecovery({
      startPrice: 1000,
      candles: 21,
      dropPercent: 20,
    });

    expect(candles).toHaveLength(21);
    const midpoint = 10;

    // First candle should be near start price
    expect(candles[0].close).toBeCloseTo(1000, -1);

    // Midpoint should be near bottom
    const bottomPrice = 1000 * 0.8;
    expect(candles[midpoint].close).toBeCloseTo(bottomPrice, -1);

    // Last candle should recover near start price
    expect(candles[candles.length - 1].close).toBeCloseTo(1000, -1);

    // Verify V shape: descending then ascending
    const firstHalfTrend = candles[midpoint].close - candles[0].close;
    const secondHalfTrend = candles[candles.length - 1].close - candles[midpoint].close;
    expect(firstHalfTrend).toBeLessThan(0); // descending
    expect(secondHalfTrend).toBeGreaterThan(0); // ascending
  });

  it('scenario builder: concatenate joins scenarios', () => {
    resetSeed(42);
    const uptrend = ScenarioBuilder.uptrend({ startPrice: 100, candles: 5 });
    const downtrend = ScenarioBuilder.downtrend({ startPrice: 200, candles: 5 });

    const combined = ScenarioBuilder.concatenate(uptrend, downtrend);

    expect(combined).toHaveLength(10);

    // Timestamps should be monotonically increasing
    for (let i = 1; i < combined.length; i++) {
      expect(combined[i].timestamp).toBeGreaterThan(combined[i - 1].timestamp);
    }

    // Timestamps should be evenly spaced (1 day apart)
    for (let i = 1; i < combined.length; i++) {
      expect(combined[i].timestamp - combined[i - 1].timestamp).toBe(86400000);
    }
  });

  it('mock exchange: high latency adds delay', async () => {
    const exchange = new MockExchangeAdapter({
      latencyMs: 50,
      initialBalances: { USDT: 10000, ETH: 0 },
    });

    const start = Date.now();
    await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'BUY',
      amount: 1,
      price: 2500,
    });
    const elapsed = Date.now() - start;

    // Should take at least the latency time
    expect(elapsed).toBeGreaterThanOrEqual(40); // small tolerance
  });

  it('mock exchange: cancel order works', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 10000, ETH: 0 },
    });

    const result = await exchange.placeOrder({
      pair: 'ETH/USDT',
      side: 'BUY',
      amount: 1,
      price: 2500,
    });

    const cancelled = await exchange.cancelOrder(result.orderId);
    expect(cancelled).toBe(true);

    const orders = exchange.getOrders();
    const order = orders.find(o => o.orderId === result.orderId);
    expect(order?.status).toBe('cancelled');
  });

  it('mock exchange: tracks order history', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 100000, ETH: 10 },
    });

    await exchange.placeOrder({ pair: 'ETH/USDT', side: 'BUY', amount: 1, price: 2500 });
    await exchange.placeOrder({ pair: 'ETH/USDT', side: 'SELL', amount: 0.5, price: 2600 });
    await exchange.placeOrder({ pair: 'BTC/USDT', side: 'BUY', amount: 0.1, price: 65000 });

    const orders = exchange.getOrders();
    expect(orders).toHaveLength(3);
    expect(orders[0].pair).toBe('ETH/USDT');
    expect(orders[0].side).toBe('BUY');
    expect(orders[1].side).toBe('SELL');
    expect(orders[2].pair).toBe('BTC/USDT');

    const fills = exchange.getFills();
    expect(fills).toHaveLength(3);
  });

  it('multiple risk alerts in sequence', async () => {
    await harness.emitRiskAlert({ type: 'drawdown', message: 'Drawdown 5%' });
    await harness.emitRiskAlert({ type: 'stop_loss', message: 'ETH/USDT stop hit' });
    await harness.emitRiskAlert({ type: 'circuit_breaker', message: 'Trading halted' });
    await harness.emitRiskAlert({ type: 'daily_loss', message: 'Daily loss limit reached' });

    const alerts = harness.getRiskAlerts();
    expect(alerts).toHaveLength(4);
    expect(alerts[0].type).toBe('drawdown');
    expect(alerts[1].type).toBe('stop_loss');
    expect(alerts[2].type).toBe('circuit_breaker');
    expect(alerts[3].type).toBe('daily_loss');
  });

  it('risk events are persisted in event store', async () => {
    await harness.emitRiskAlert({ type: 'stop_loss', message: 'Stop hit at -3%' });
    await harness.emitRiskAlert({ type: 'drawdown', message: 'Max drawdown breached' });

    const storedCount = harness.getEventCount(Events.RISK_ALERT);
    expect(storedCount).toBe(2);

    const stored = harness.eventStore.query({ type: Events.RISK_ALERT });
    expect(stored).toHaveLength(2);
    expect(stored[0].payload.type).toBe('stop_loss');
    expect(stored[1].payload.type).toBe('drawdown');
  });

  it('mock exchange reset clears all state', async () => {
    const exchange = new MockExchangeAdapter({
      initialBalances: { USDT: 10000 },
    });

    await exchange.placeOrder({ pair: 'ETH/USDT', side: 'BUY', amount: 1, price: 2500 });

    // After order, balances changed
    expect(exchange.getBalances().ETH).toBe(1);
    expect(exchange.getOrders()).toHaveLength(1);
    expect(exchange.getFills()).toHaveLength(1);

    exchange.reset();

    // After reset, everything is back to initial
    expect(exchange.getBalances().USDT).toBe(10000);
    expect(exchange.getBalances().ETH).toBeUndefined();
    expect(exchange.getOrders()).toHaveLength(0);
    expect(exchange.getFills()).toHaveLength(0);
  });

  it('scenario builder: candle properties are realistic', () => {
    resetSeed(42);
    const candles = ScenarioBuilder.uptrend({
      startPrice: 2500,
      candles: 10,
      volatility: 0.005,
    });

    for (const candle of candles) {
      // High >= close and high >= open
      expect(candle.high).toBeGreaterThanOrEqual(candle.close);
      expect(candle.high).toBeGreaterThanOrEqual(candle.open);

      // Low <= close and low <= open
      expect(candle.low).toBeLessThanOrEqual(candle.close);
      expect(candle.low).toBeLessThanOrEqual(candle.open);

      // Volume is positive
      expect(candle.volume).toBeGreaterThan(0);

      // Timestamp is positive
      expect(candle.timestamp).toBeGreaterThan(0);

      // Prices are positive
      expect(candle.open).toBeGreaterThan(0);
      expect(candle.high).toBeGreaterThan(0);
      expect(candle.low).toBeGreaterThan(0);
      expect(candle.close).toBeGreaterThan(0);
    }
  });
});
