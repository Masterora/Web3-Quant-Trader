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

/** Helper: create a candle */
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

/**
 * A multi-timeframe strategy that declares required timeframes
 * and uses data from multiple timeframes in its analysis.
 */
class MultiTimeframeTestStrategy extends BaseStrategy {
  name = 'multi_tf_test';

  /** Stores the last context received by analyzeMultiTimeframe for test assertions */
  lastContext: AnalysisContext | null = null;

  getMinCandlesRequired(): number {
    return 10;
  }

  getRequiredTimeframes(): string[] {
    return ['5m', '15m'];
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    // Single-timeframe fallback
    return this.createSignal('HOLD', 0, pair, currentPrice, 'single-tf fallback');
  }

  async analyzeMultiTimeframe(context: AnalysisContext): Promise<TradeSignal> {
    this.lastContext = context;

    const candles5m = context.candles.get('5m') || [];
    const candles15m = context.candles.get('15m') || [];

    if (candles5m.length === 0 || candles15m.length === 0) {
      return this.createSignal('HOLD', 0, context.pair, context.currentPrice, 'missing timeframe data');
    }

    // Simple multi-TF logic: if 5m close > 15m close, BUY; otherwise SELL
    const latest5m = candles5m[candles5m.length - 1].close;
    const latest15m = candles15m[candles15m.length - 1].close;

    if (latest5m > latest15m) {
      return this.createSignal('BUY', 0.8, context.pair, context.currentPrice,
        `Multi-TF: 5m(${latest5m}) > 15m(${latest15m})`,
        { latest5m, latest15m });
    }

    return this.createSignal('SELL', 0.6, context.pair, context.currentPrice,
      `Multi-TF: 5m(${latest5m}) <= 15m(${latest15m})`,
      { latest5m, latest15m });
  }
}

/**
 * A strategy that does NOT declare required timeframes (returns undefined).
 */
class SingleTimeframeStrategy extends BaseStrategy {
  name = 'single_tf_test';

  getMinCandlesRequired(): number {
    return 5;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    return this.createSignal('HOLD', 0.5, pair, currentPrice, 'single tf analysis');
  }
}

describe('Multi-Timeframe Strategy Support', () => {
  const candles5m = Array.from({ length: 20 }, (_, i) => makeCandle(105 + i * 0.5));
  const candles15m = Array.from({ length: 20 }, (_, i) => makeCandle(100 + i * 0.3));

  it('getRequiredTimeframes returns the correct timeframes', () => {
    const strategy = new MultiTimeframeTestStrategy();
    const timeframes = strategy.getRequiredTimeframes();
    expect(timeframes).toEqual(['5m', '15m']);
  });

  it('analyzeMultiTimeframe receives the correct candle map', async () => {
    const strategy = new MultiTimeframeTestStrategy();

    const context: AnalysisContext = {
      pair: 'ETH/USDC',
      currentPrice: 2000,
      candles: new Map([
        ['5m', candles5m],
        ['15m', candles15m],
      ]),
      primaryTimeframe: '15m',
    };

    const signal = await strategy.analyzeMultiTimeframe(context);

    // Verify the context was received correctly
    expect(strategy.lastContext).not.toBeNull();
    expect(strategy.lastContext!.pair).toBe('ETH/USDC');
    expect(strategy.lastContext!.currentPrice).toBe(2000);
    expect(strategy.lastContext!.primaryTimeframe).toBe('15m');
    expect(strategy.lastContext!.candles.size).toBe(2);
    expect(strategy.lastContext!.candles.get('5m')).toBe(candles5m);
    expect(strategy.lastContext!.candles.get('15m')).toBe(candles15m);

    // 5m candles close higher than 15m candles, so expect BUY
    expect(signal.signal).toBe('BUY');
    expect(signal.strength).toBe(0.8);
    expect(signal.strategy).toBe('multi_tf_test');
  });

  it('multi-tf strategy generates correct signal based on cross-timeframe data', async () => {
    const strategy = new MultiTimeframeTestStrategy();

    // Create data where 5m < 15m to trigger SELL
    const low5m = Array.from({ length: 20 }, (_, i) => makeCandle(90 + i * 0.1));
    const high15m = Array.from({ length: 20 }, (_, i) => makeCandle(100 + i * 0.5));

    const context: AnalysisContext = {
      pair: 'BTC/USDC',
      currentPrice: 67000,
      candles: new Map([
        ['5m', low5m],
        ['15m', high15m],
      ]),
      primaryTimeframe: '15m',
    };

    const signal = await strategy.analyzeMultiTimeframe(context);
    expect(signal.signal).toBe('SELL');
    expect(signal.strength).toBe(0.6);
    expect(signal.metadata?.latest5m).toBeLessThanOrEqual(signal.metadata?.latest15m);
  });

  it('multi-tf strategy handles missing timeframe data', async () => {
    const strategy = new MultiTimeframeTestStrategy();

    const context: AnalysisContext = {
      pair: 'ETH/USDC',
      currentPrice: 2000,
      candles: new Map([
        ['5m', candles5m],
        // '15m' is missing
      ]),
      primaryTimeframe: '15m',
    };

    const signal = await strategy.analyzeMultiTimeframe(context);
    expect(signal.signal).toBe('HOLD');
    expect(signal.reason).toBe('missing timeframe data');
  });

  it('single-tf strategy has undefined getRequiredTimeframes', () => {
    const strategy = new SingleTimeframeStrategy();
    expect(strategy.getRequiredTimeframes()).toBeUndefined();
  });

  it('single-tf strategy analyzeMultiTimeframe delegates to analyze', async () => {
    const strategy = new SingleTimeframeStrategy();

    const context: AnalysisContext = {
      pair: 'ETH/USDC',
      currentPrice: 2000,
      candles: new Map([
        ['15m', candles15m],
      ]),
      primaryTimeframe: '15m',
    };

    // Default implementation delegates to analyze()
    const signal = await strategy.analyzeMultiTimeframe(context);
    expect(signal.signal).toBe('HOLD');
    expect(signal.strength).toBe(0.5);
    expect(signal.reason).toBe('single tf analysis');
  });

  it('engine-like multi-timeframe dispatch works correctly', async () => {
    // Simulate what the trading engine does:
    // 1. Check getRequiredTimeframes()
    // 2. If defined, call analyzeMultiTimeframe
    // 3. Otherwise, call analyze()

    const multiStrategy = new MultiTimeframeTestStrategy();
    const singleStrategy = new SingleTimeframeStrategy();

    // For multi-tf strategy
    const requiredTFs = multiStrategy.getRequiredTimeframes?.();
    expect(requiredTFs).toBeDefined();
    expect(requiredTFs!.length).toBeGreaterThan(0);

    if (requiredTFs && requiredTFs.length > 0) {
      const candleMap = new Map<string, Candle[]>();
      candleMap.set('5m', candles5m);
      candleMap.set('15m', candles15m);

      const signal = await multiStrategy.analyzeMultiTimeframe({
        pair: 'ETH/USDC',
        currentPrice: 2000,
        candles: candleMap,
        primaryTimeframe: '15m',
      });

      expect(signal.signal).toBe('BUY');
    }

    // For single-tf strategy
    const singleTFs = singleStrategy.getRequiredTimeframes?.();
    expect(singleTFs).toBeUndefined();

    const signal = await singleStrategy.analyze(candles15m, 'ETH/USDC', 2000);
    expect(signal.signal).toBe('HOLD');
  });
});
