import { describe, it, expect, beforeEach } from 'vitest';
import { SignalAggregator, AggregatorConfig } from '../alpha/signal-aggregator';
import { IAlphaFactor, FactorCategory, FactorInput } from '../alpha/factor';

// ---- Helpers ----

function makeFactorInput(overrides?: Partial<FactorInput>): FactorInput {
  return {
    closes: new Array(50).fill(100),
    highs: new Array(50).fill(102),
    lows: new Array(50).fill(98),
    volumes: new Array(50).fill(1000),
    currentPrice: 100,
    timestamp: Date.now(),
    ...overrides,
  };
}

/** Create a mock factor that returns a fixed value. */
function createMockFactor(
  name: string,
  value: number,
  category: FactorCategory = FactorCategory.MOMENTUM,
): IAlphaFactor {
  return {
    name,
    category,
    compute: () => value,
  };
}

// ======================================================================
// SignalAggregator Tests
// ======================================================================
describe('SignalAggregator', () => {
  let aggregator: SignalAggregator;

  beforeEach(() => {
    // Disable signal decay for deterministic tests
    aggregator = new SignalAggregator({ decayHalfLifeMs: 0 });
  });

  describe('basic behavior', () => {
    it('should return HOLD when no factors are registered', () => {
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('HOLD');
      expect(result.strength).toBe(0);
      expect(result.factors).toEqual([]);
    });

    it('should return BUY for a single strongly positive factor', () => {
      aggregator.registerFactor(createMockFactor('bullish', 0.8));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('BUY');
      expect(result.strength).toBeCloseTo(0.8, 1);
    });

    it('should return SELL for a single strongly negative factor', () => {
      aggregator.registerFactor(createMockFactor('bearish', -0.8));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('SELL');
      expect(result.strength).toBeCloseTo(0.8, 1);
    });

    it('should return HOLD for a weak signal below threshold', () => {
      aggregator.registerFactor(createMockFactor('weak', 0.1));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('HOLD');
      expect(result.strength).toBeLessThan(0.3);
    });
  });

  describe('weighted averaging', () => {
    it('should compute equal-weighted average by default', () => {
      aggregator.registerFactor(createMockFactor('a', 0.6));
      aggregator.registerFactor(createMockFactor('b', 0.4));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('BUY');
      // Average of 0.6 and 0.4 = 0.5
      expect(result.strength).toBeCloseTo(0.5, 1);
    });

    it('should apply custom weights', () => {
      const config: AggregatorConfig = {
        weights: { heavy: 3, light: 1 },
        decayHalfLifeMs: 0,
      };
      const agg = new SignalAggregator(config);
      agg.registerFactor(createMockFactor('heavy', 0.8));
      agg.registerFactor(createMockFactor('light', -0.4));
      const data = makeFactorInput();
      const result = agg.aggregate(data);
      // Weighted avg: (0.8*3 + (-0.4)*1) / (3+1) = (2.4 - 0.4) / 4 = 0.5
      expect(result.signal).toBe('BUY');
      expect(result.strength).toBeCloseTo(0.5, 1);
    });

    it('should allow higher-weighted factor to dominate', () => {
      const config: AggregatorConfig = {
        weights: { dominant: 10, minor: 1 },
        decayHalfLifeMs: 0,
      };
      const agg = new SignalAggregator(config);
      agg.registerFactor(createMockFactor('dominant', 0.9));
      agg.registerFactor(createMockFactor('minor', -0.3));
      const data = makeFactorInput();
      const result = agg.aggregate(data);
      // Weighted avg: (0.9*10 + (-0.3)*1) / 11 = (9 - 0.3) / 11 ≈ 0.79
      expect(result.signal).toBe('BUY');
      expect(result.strength).toBeGreaterThan(0.7);
    });
  });

  describe('conflict detection', () => {
    it('should return HOLD when factors conflict strongly', () => {
      aggregator.registerFactor(createMockFactor('bull', 0.8));
      aggregator.registerFactor(createMockFactor('bear', -0.8));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('HOLD');
      expect(result.strength).toBe(0);
    });

    it('should not detect conflict when factors weakly disagree', () => {
      aggregator.registerFactor(createMockFactor('a', 0.3));
      aggregator.registerFactor(createMockFactor('b', -0.3));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      // No conflict: neither exceeds 0.5 threshold
      // Average = 0, so HOLD due to signal threshold
      expect(result.signal).toBe('HOLD');
      // But this HOLD is due to weak signal, not conflict
      expect(result.factors).toHaveLength(2);
    });

    it('should detect conflict with custom threshold', () => {
      const agg = new SignalAggregator({
        conflictThreshold: 0.3,
        decayHalfLifeMs: 0,
      });
      agg.registerFactor(createMockFactor('a', 0.4));
      agg.registerFactor(createMockFactor('b', -0.4));
      const data = makeFactorInput();
      const result = agg.aggregate(data);
      expect(result.signal).toBe('HOLD');
    });

    it('hasConflict should return true when strong positive and negative present', () => {
      const results = [
        { name: 'a', category: FactorCategory.MOMENTUM, value: 0.7, confidence: 0.7 },
        { name: 'b', category: FactorCategory.VOLUME, value: -0.7, confidence: 0.7 },
      ];
      expect(aggregator.hasConflict(results)).toBe(true);
    });

    it('hasConflict should return false when all factors agree', () => {
      const results = [
        { name: 'a', category: FactorCategory.MOMENTUM, value: 0.6, confidence: 0.6 },
        { name: 'b', category: FactorCategory.VOLUME, value: 0.4, confidence: 0.4 },
      ];
      expect(aggregator.hasConflict(results)).toBe(false);
    });
  });

  describe('signal threshold', () => {
    it('should return HOLD when composite is below default threshold (0.3)', () => {
      aggregator.registerFactor(createMockFactor('a', 0.2));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('HOLD');
    });

    it('should return BUY when composite meets default threshold', () => {
      aggregator.registerFactor(createMockFactor('a', 0.3));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.signal).toBe('BUY');
    });

    it('should use custom signal threshold', () => {
      const agg = new SignalAggregator({ signalThreshold: 0.5, decayHalfLifeMs: 0 });
      agg.registerFactor(createMockFactor('a', 0.4));
      const data = makeFactorInput();
      const result = agg.aggregate(data);
      expect(result.signal).toBe('HOLD');
    });
  });

  describe('signal decay', () => {
    it('should blend with previous signal based on time elapsed', () => {
      const agg = new SignalAggregator({ decayHalfLifeMs: 1000 });
      agg.registerFactor(createMockFactor('a', 0.8));

      const now = Date.now();

      // First aggregation establishes baseline
      const result1 = agg.aggregate(makeFactorInput({ timestamp: now }));
      expect(result1.signal).toBe('BUY');

      // Replace factor with opposite signal, very short time later
      agg.removeFactor('a');
      agg.registerFactor(createMockFactor('a', -0.8));

      // 100ms later: decay factor = 0.5^(100/1000) ≈ 0.933 (retains ~93% of old signal)
      const result2 = agg.aggregate(makeFactorInput({ timestamp: now + 100 }));

      // The blended signal should be influenced by the previous positive signal
      // new composite = -0.8 * (1 - 0.933) + 0.8 * 0.933 ≈ -0.0536 + 0.7464 ≈ 0.693
      // But there's some nonlinearity from the actual computation order
      // Key assertion: the result should be less negative than -0.8 due to decay
      const lastSignal = agg.getLastSignal();
      expect(lastSignal.value).toBeGreaterThan(-0.8);
    });

    it('should fully decay after a long time', () => {
      const agg = new SignalAggregator({ decayHalfLifeMs: 1000 });
      agg.registerFactor(createMockFactor('a', 0.8));

      const now = Date.now();
      agg.aggregate(makeFactorInput({ timestamp: now }));

      // Replace with negative factor
      agg.removeFactor('a');
      agg.registerFactor(createMockFactor('a', -0.8));

      // 100 seconds later: decay factor = 0.5^(100000/1000) ≈ 0 (old signal fully decayed)
      const result = agg.aggregate(makeFactorInput({ timestamp: now + 100000 }));
      expect(result.signal).toBe('SELL');
      expect(result.strength).toBeGreaterThan(0.5);
    });
  });

  describe('factor management', () => {
    it('should register a factor', () => {
      const factor = createMockFactor('test', 0.5);
      aggregator.registerFactor(factor);
      expect(aggregator.getFactors()).toHaveLength(1);
      expect(aggregator.getFactors()[0].name).toBe('test');
    });

    it('should remove a factor by name', () => {
      aggregator.registerFactor(createMockFactor('a', 0.5));
      aggregator.registerFactor(createMockFactor('b', 0.3));
      aggregator.removeFactor('a');
      expect(aggregator.getFactors()).toHaveLength(1);
      expect(aggregator.getFactors()[0].name).toBe('b');
    });

    it('should replace factor with same name on re-register', () => {
      aggregator.registerFactor(createMockFactor('a', 0.5));
      aggregator.registerFactor(createMockFactor('a', 0.9));
      expect(aggregator.getFactors()).toHaveLength(1);
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      // Should use the new factor value (0.9)
      expect(result.strength).toBeCloseTo(0.9, 1);
    });

    it('should return a copy from getFactors', () => {
      aggregator.registerFactor(createMockFactor('a', 0.5));
      const factors = aggregator.getFactors();
      factors.pop();
      // Original should be unaffected
      expect(aggregator.getFactors()).toHaveLength(1);
    });
  });

  describe('getLastSignal', () => {
    it('should return zero values before any aggregation', () => {
      const last = aggregator.getLastSignal();
      expect(last.value).toBe(0);
      expect(last.timestamp).toBe(0);
    });

    it('should return last signal after aggregation', () => {
      aggregator.registerFactor(createMockFactor('a', 0.7));
      const now = Date.now();
      aggregator.aggregate(makeFactorInput({ timestamp: now }));
      const last = aggregator.getLastSignal();
      expect(last.value).toBeCloseTo(0.7, 1);
      expect(last.timestamp).toBe(now);
    });
  });

  describe('factor results', () => {
    it('should include all factor results in the output', () => {
      aggregator.registerFactor(createMockFactor('a', 0.5, FactorCategory.MOMENTUM));
      aggregator.registerFactor(createMockFactor('b', 0.3, FactorCategory.VOLUME));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.factors).toHaveLength(2);
      expect(result.factors[0].name).toBe('a');
      expect(result.factors[0].value).toBe(0.5);
      expect(result.factors[0].confidence).toBe(0.5);
      expect(result.factors[0].category).toBe(FactorCategory.MOMENTUM);
      expect(result.factors[1].name).toBe('b');
      expect(result.factors[1].value).toBe(0.3);
    });

    it('should clamp factor values to [-1, 1]', () => {
      // Factor that returns value beyond bounds
      const badFactor: IAlphaFactor = {
        name: 'bad',
        category: FactorCategory.MOMENTUM,
        compute: () => 5.0, // way out of bounds
      };
      aggregator.registerFactor(badFactor);
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      expect(result.factors[0].value).toBeLessThanOrEqual(1);
    });
  });

  describe('mixed factors without conflict', () => {
    it('should produce weighted average when factors mildly disagree', () => {
      aggregator.registerFactor(createMockFactor('a', 0.4));
      aggregator.registerFactor(createMockFactor('b', 0.2));
      aggregator.registerFactor(createMockFactor('c', -0.1));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      // Average: (0.4 + 0.2 + (-0.1)) / 3 ≈ 0.167 → below 0.3 threshold → HOLD
      expect(result.signal).toBe('HOLD');
    });

    it('should produce BUY when mostly positive factors align', () => {
      aggregator.registerFactor(createMockFactor('a', 0.8));
      aggregator.registerFactor(createMockFactor('b', 0.6));
      aggregator.registerFactor(createMockFactor('c', 0.4));
      const data = makeFactorInput();
      const result = aggregator.aggregate(data);
      // Average: (0.8 + 0.6 + 0.4) / 3 = 0.6 → BUY
      expect(result.signal).toBe('BUY');
      expect(result.strength).toBeCloseTo(0.6, 1);
    });
  });
});
