import { describe, it, expect, vi } from 'vitest';
import { BaseStrategy, AnalysisContext } from '../strategies/base-strategy';
import { Candle, TradeSignal } from '../utils/types';

// Mock logger to avoid Winston initialization
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

/** Helper: create a simple candle */
function makeCandle(close: number, timestamp?: number): Candle {
  return {
    timestamp: timestamp ?? Date.now(),
    open: close * 0.99,
    high: close * 1.01,
    low: close * 0.98,
    close,
    volume: 1000,
  };
}

/** A synchronous-style strategy that returns immediately (via async wrapper) */
class SyncStyleStrategy extends BaseStrategy {
  name = 'sync_style';

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    if (candles.length === 0) {
      return this.createSignal('HOLD', 0, pair, currentPrice, 'no data');
    }
    return this.createSignal('BUY', 0.7, pair, currentPrice, 'sync-style buy');
  }

  getMinCandlesRequired(): number {
    return 5;
  }
}

/** An async strategy that delays before returning (simulates async work) */
class DelayedAsyncStrategy extends BaseStrategy {
  name = 'delayed_async';

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    // Simulate async work (e.g., external API call, model inference)
    await new Promise<void>(resolve => setTimeout(resolve, 50));
    return this.createSignal('SELL', 0.9, pair, currentPrice, 'delayed async sell');
  }

  getMinCandlesRequired(): number {
    return 10;
  }
}

describe('Async Strategy Support', () => {
  const candles = Array.from({ length: 20 }, (_, i) => makeCandle(100 + i));

  it('sync-style strategy returns a Promise<TradeSignal>', async () => {
    const strategy = new SyncStyleStrategy();
    const result = strategy.analyze(candles, 'ETH/USDC', 119);

    // Should be a promise
    expect(result).toBeInstanceOf(Promise);

    const signal = await result;
    expect(signal.signal).toBe('BUY');
    expect(signal.strength).toBe(0.7);
    expect(signal.strategy).toBe('sync_style');
    expect(signal.pair).toBe('ETH/USDC');
    expect(signal.reason).toBe('sync-style buy');
  });

  it('delayed async strategy resolves after async work', async () => {
    const strategy = new DelayedAsyncStrategy();
    const start = Date.now();
    const signal = await strategy.analyze(candles, 'BTC/USDC', 67000);
    const elapsed = Date.now() - start;

    expect(signal.signal).toBe('SELL');
    expect(signal.strength).toBe(0.9);
    expect(signal.strategy).toBe('delayed_async');
    expect(signal.reason).toBe('delayed async sell');
    // Should have taken at least ~50ms due to setTimeout
    expect(elapsed).toBeGreaterThanOrEqual(40);
  });

  it('analyzeMultiTimeframe defaults to single-timeframe analyze', async () => {
    const strategy = new SyncStyleStrategy();

    const context: AnalysisContext = {
      pair: 'ETH/USDC',
      currentPrice: 119,
      candles: new Map([['15m', candles]]),
      primaryTimeframe: '15m',
    };

    const signal = await strategy.analyzeMultiTimeframe(context);

    // Should delegate to the single-timeframe analyze() method
    expect(signal.signal).toBe('BUY');
    expect(signal.strength).toBe(0.7);
    expect(signal.strategy).toBe('sync_style');
  });

  it('analyzeMultiTimeframe handles missing primary timeframe gracefully', async () => {
    const strategy = new SyncStyleStrategy();

    const context: AnalysisContext = {
      pair: 'ETH/USDC',
      currentPrice: 119,
      candles: new Map([['5m', candles]]), // primary timeframe '15m' is not in the map
      primaryTimeframe: '15m',
    };

    const signal = await strategy.analyzeMultiTimeframe(context);

    // With empty candles array, strategy returns HOLD
    expect(signal.signal).toBe('HOLD');
    expect(signal.reason).toBe('no data');
  });

  it('lifecycle hooks have default no-op implementations', async () => {
    const strategy = new SyncStyleStrategy();

    // These should not throw
    await strategy.initialize();
    await strategy.dispose();
  });

  it('getRequiredTimeframes returns undefined by default', () => {
    const strategy = new SyncStyleStrategy();
    expect(strategy.getRequiredTimeframes()).toBeUndefined();
  });
});
