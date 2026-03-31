import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AlphaStrategy } from '../strategies/alpha-strategy';
import type { Candle } from '../utils/types';
import type { AggregateResult } from '../alpha/signal-aggregator';
import { FactorCategory, type FactorResult } from '../alpha/factor';

// Mock logger to avoid Winston initialization
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// ---- Helpers ----

/** Create a simple candle with sensible defaults derived from the close price. */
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

/** Create a batch of candles. */
function makeCandles(count: number, basePrice: number = 100): Candle[] {
  return Array.from({ length: count }, (_, i) =>
    makeCandle(basePrice + i, 1700000000000 + i * 60000),
  );
}

/** Build a mock SignalAggregator with a controllable aggregate() stub. */
function createMockAggregator(result?: Partial<AggregateResult>) {
  const defaultResult: AggregateResult = {
    signal: 'HOLD',
    strength: 0,
    factors: [],
  };
  return {
    aggregate: vi.fn().mockReturnValue({ ...defaultResult, ...result }),
    registerFactor: vi.fn(),
    removeFactor: vi.fn(),
    getFactors: vi.fn().mockReturnValue([]),
    getLastSignal: vi.fn().mockReturnValue({ value: 0, timestamp: 0 }),
  };
}

// ======================================================================
// AlphaStrategy Tests
// ======================================================================
describe('AlphaStrategy', () => {
  let mockAggregator: ReturnType<typeof createMockAggregator>;
  let strategy: AlphaStrategy;

  beforeEach(() => {
    mockAggregator = createMockAggregator();
    strategy = new AlphaStrategy(mockAggregator as any);
  });

  // ---- Constructor & Properties ----

  describe('constructor and properties', () => {
    it('should set name to alpha_composite', () => {
      expect(strategy.name).toBe('alpha_composite');
    });

    it('should accept a SignalAggregator in the constructor', () => {
      // Strategy should be created without errors
      const s = new AlphaStrategy(mockAggregator as any);
      expect(s).toBeInstanceOf(AlphaStrategy);
    });

    it('should return default minCandles of 35', () => {
      expect(strategy.getMinCandlesRequired()).toBe(35);
    });

    it('should accept a custom minCandles value', () => {
      const s = new AlphaStrategy(mockAggregator as any, 50);
      expect(s.getMinCandlesRequired()).toBe(50);
    });
  });

  // ---- analyze() — Signal Mapping ----

  describe('analyze signal mapping', () => {
    it('should return HOLD when aggregator returns HOLD', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.signal).toBe('HOLD');
    });

    it('should return BUY when aggregator signals BUY', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.8,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'ETH/USDT', 3500);
      expect(result.signal).toBe('BUY');
    });

    it('should return SELL when aggregator signals SELL', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'SELL',
        strength: 0.7,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'SOL/USDT', 120);
      expect(result.signal).toBe('SELL');
    });
  });

  // ---- analyze() — Strength ----

  describe('analyze strength', () => {
    it('should pass through the strength from the aggregator result', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.65,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.strength).toBe(0.65);
    });

    it('should clamp strength to [0, 1] via createSignal', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 1.5, // out of bounds
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.strength).toBeLessThanOrEqual(1);
    });

    it('should return strength 0 for neutral HOLD', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.strength).toBe(0);
    });
  });

  // ---- analyze() — TradeSignal Fields ----

  describe('analyze TradeSignal fields', () => {
    it('should include the correct pair in the result', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.5,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'DOGE/USDT', 0.08);
      expect(result.pair).toBe('DOGE/USDT');
    });

    it('should include the correct price in the result', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'SELL',
        strength: 0.6,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 42000);
      expect(result.price).toBe(42000);
    });

    it('should include a numeric timestamp', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0,
        factors: [],
      });

      const before = Date.now();
      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      const after = Date.now();

      expect(result.timestamp).toBeGreaterThanOrEqual(before);
      expect(result.timestamp).toBeLessThanOrEqual(after);
    });

    it('should set strategy name to alpha_composite in the signal', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.5,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.strategy).toBe('alpha_composite');
    });
  });

  // ---- analyze() — Reason ----

  describe('analyze reason', () => {
    it('should include factor names and values in the reason', async () => {
      const factors: FactorResult[] = [
        { name: 'momentum', category: FactorCategory.MOMENTUM, value: 0.6, confidence: 0.6 },
        { name: 'volume', category: FactorCategory.VOLUME, value: 0.3, confidence: 0.3 },
      ];
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.45,
        factors,
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.reason).toContain('momentum=0.60');
      expect(result.reason).toContain('volume=0.30');
    });

    it('should include signal direction and strength in the reason', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'SELL',
        strength: 0.75,
        factors: [
          { name: 'mean_reversion', category: FactorCategory.MEAN_REVERSION, value: -0.75, confidence: 0.75 },
        ],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.reason).toContain('SELL');
      expect(result.reason).toContain('0.75');
    });

    it('should mention no factors when aggregator returns empty factors', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.reason).toContain('no factors registered');
    });
  });

  // ---- analyze() — Metadata ----

  describe('analyze metadata', () => {
    it('should include factor results in metadata', async () => {
      const factors: FactorResult[] = [
        { name: 'momentum', category: FactorCategory.MOMENTUM, value: 0.5, confidence: 0.5 },
      ];
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.5,
        factors,
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.metadata).toBeDefined();
      expect(result.metadata!.factors).toEqual(factors);
    });

    it('should include empty factors array in metadata when no factors', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.metadata!.factors).toEqual([]);
    });
  });

  // ---- analyze() — FactorInput Conversion ----

  describe('candle to FactorInput conversion', () => {
    it('should pass closes from candles to the aggregator', async () => {
      const candles = [makeCandle(100), makeCandle(200), makeCandle(300)];

      await strategy.analyze(candles, 'BTC/USDT', 300);

      const callArg = mockAggregator.aggregate.mock.calls[0][0];
      expect(callArg.closes).toEqual([100, 200, 300]);
    });

    it('should pass highs from candles to the aggregator', async () => {
      const candles = [makeCandle(100), makeCandle(200)];

      await strategy.analyze(candles, 'BTC/USDT', 200);

      const callArg = mockAggregator.aggregate.mock.calls[0][0];
      // highs = close * 1.01
      expect(callArg.highs[0]).toBeCloseTo(101, 0);
      expect(callArg.highs[1]).toBeCloseTo(202, 0);
    });

    it('should pass lows from candles to the aggregator', async () => {
      const candles = [makeCandle(100), makeCandle(200)];

      await strategy.analyze(candles, 'BTC/USDT', 200);

      const callArg = mockAggregator.aggregate.mock.calls[0][0];
      // lows = close * 0.98
      expect(callArg.lows[0]).toBeCloseTo(98, 0);
      expect(callArg.lows[1]).toBeCloseTo(196, 0);
    });

    it('should pass volumes from candles to the aggregator', async () => {
      const candles = [makeCandle(100), makeCandle(200)];

      await strategy.analyze(candles, 'BTC/USDT', 200);

      const callArg = mockAggregator.aggregate.mock.calls[0][0];
      expect(callArg.volumes).toEqual([1000, 1000]);
    });

    it('should pass currentPrice to the aggregator', async () => {
      await strategy.analyze(makeCandles(5), 'BTC/USDT', 42000);

      const callArg = mockAggregator.aggregate.mock.calls[0][0];
      expect(callArg.currentPrice).toBe(42000);
    });

    it('should include a timestamp in the FactorInput', async () => {
      const before = Date.now();
      await strategy.analyze(makeCandles(5), 'BTC/USDT', 50000);
      const after = Date.now();

      const callArg = mockAggregator.aggregate.mock.calls[0][0];
      expect(callArg.timestamp).toBeGreaterThanOrEqual(before);
      expect(callArg.timestamp).toBeLessThanOrEqual(after);
    });
  });

  // ---- analyze() — Edge Cases ----

  describe('edge cases', () => {
    it('should return HOLD with reason when candles array is empty', async () => {
      const result = await strategy.analyze([], 'BTC/USDT', 50000);

      expect(result.signal).toBe('HOLD');
      expect(result.strength).toBe(0);
      expect(result.reason).toBe('No candle data available');
      // Aggregator should NOT be called with empty data
      expect(mockAggregator.aggregate).not.toHaveBeenCalled();
    });

    it('should work with a single candle', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0.1,
        factors: [],
      });

      const result = await strategy.analyze([makeCandle(100)], 'BTC/USDT', 100);
      expect(result.signal).toBe('HOLD');
      expect(mockAggregator.aggregate).toHaveBeenCalledTimes(1);
    });

    it('should work with exactly minCandles candles', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.5,
        factors: [],
      });

      const candles = makeCandles(35);
      const result = await strategy.analyze(candles, 'ETH/USDT', 3500);
      expect(result.signal).toBe('BUY');
      expect(mockAggregator.aggregate).toHaveBeenCalledTimes(1);
    });

    it('should handle aggregator returning maximum strength', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 1.0,
        factors: [
          { name: 'all_in', category: FactorCategory.MOMENTUM, value: 1.0, confidence: 1.0 },
        ],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.signal).toBe('BUY');
      expect(result.strength).toBe(1);
    });

    it('should handle aggregator returning zero strength', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'HOLD',
        strength: 0,
        factors: [],
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.strength).toBe(0);
    });

    it('should handle various trading pairs', async () => {
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.5,
        factors: [],
      });

      const pairs = ['BTC/USDT', 'ETH/USDC', 'SOL/DAI', 'DOGE/USDT'];
      for (const pair of pairs) {
        const result = await strategy.analyze(makeCandles(40), pair, 100);
        expect(result.pair).toBe(pair);
        expect(result.strategy).toBe('alpha_composite');
      }
    });
  });

  // ---- Lifecycle Hooks ----

  describe('lifecycle hooks', () => {
    it('should have no-op initialize by default', async () => {
      await expect(strategy.initialize()).resolves.toBeUndefined();
    });

    it('should have no-op dispose by default', async () => {
      await expect(strategy.dispose()).resolves.toBeUndefined();
    });

    it('should return undefined for getRequiredTimeframes', () => {
      expect(strategy.getRequiredTimeframes()).toBeUndefined();
    });
  });

  // ---- Multiple Factor Results ----

  describe('multiple factor results', () => {
    it('should format reason with multiple factors', async () => {
      const factors: FactorResult[] = [
        { name: 'momentum', category: FactorCategory.MOMENTUM, value: 0.8, confidence: 0.8 },
        { name: 'mean_reversion', category: FactorCategory.MEAN_REVERSION, value: -0.2, confidence: 0.2 },
        { name: 'volatility', category: FactorCategory.VOLATILITY, value: 0.3, confidence: 0.3 },
      ];
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.3,
        factors,
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.reason).toContain('momentum=0.80');
      expect(result.reason).toContain('mean_reversion=-0.20');
      expect(result.reason).toContain('volatility=0.30');
    });

    it('should pass all factor results in metadata', async () => {
      const factors: FactorResult[] = [
        { name: 'a', category: FactorCategory.MOMENTUM, value: 0.5, confidence: 0.5 },
        { name: 'b', category: FactorCategory.VOLUME, value: 0.3, confidence: 0.3 },
        { name: 'c', category: FactorCategory.VOLATILITY, value: -0.1, confidence: 0.1 },
      ];
      mockAggregator.aggregate.mockReturnValue({
        signal: 'BUY',
        strength: 0.23,
        factors,
      });

      const result = await strategy.analyze(makeCandles(40), 'BTC/USDT', 50000);
      expect(result.metadata!.factors).toHaveLength(3);
      expect(result.metadata!.factors[0].name).toBe('a');
      expect(result.metadata!.factors[2].name).toBe('c');
    });
  });
});
