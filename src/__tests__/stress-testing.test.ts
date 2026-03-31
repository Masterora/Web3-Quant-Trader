import { describe, it, expect } from 'vitest';
import { StatisticsUtils } from '../backtest/statistics';
import { StressTester } from '../backtest/stress-testing';
import type { Candle } from '../utils/types';

// ─── Helper: generate candle array ──────────────────────────────────────────

function makeCandles(count: number, basePrice: number = 100, baseVolume: number = 1000): Candle[] {
  const candles: Candle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = price + (Math.sin(i * 0.5) * 2); // gentle oscillation
    const high = Math.max(open, close) + 1;
    const low = Math.min(open, close) - 1;
    candles.push({
      timestamp: 1000000 + i * 60000,
      open,
      high,
      low,
      close,
      volume: baseVolume,
    });
    price = close;
  }
  return candles;
}

// ─── StatisticsUtils ─────────────────────────────────────────────────────────

describe('StatisticsUtils', () => {
  // ─── mean ──────────────────────────────────────────────────────────

  describe('mean', () => {
    it('correct calculation for normal array', () => {
      expect(StatisticsUtils.mean([1, 2, 3, 4, 5])).toBeCloseTo(3, 10);
    });

    it('empty array returns 0', () => {
      expect(StatisticsUtils.mean([])).toBe(0);
    });

    it('single element returns that element', () => {
      expect(StatisticsUtils.mean([42])).toBe(42);
    });
  });

  // ─── variance ──────────────────────────────────────────────────────

  describe('variance', () => {
    it('sample variance uses n-1 denominator', () => {
      // [2, 4, 4, 4, 5, 5, 7, 9], mean=5, sum_sq=32, sample_var=32/7
      const data = [2, 4, 4, 4, 5, 5, 7, 9];
      expect(StatisticsUtils.variance(data)).toBeCloseTo(32 / 7, 8);
    });

    it('population variance uses n denominator', () => {
      const data = [2, 4, 4, 4, 5, 5, 7, 9];
      expect(StatisticsUtils.variance(data, true)).toBeCloseTo(32 / 8, 8);
    });

    it('single element returns 0', () => {
      expect(StatisticsUtils.variance([5])).toBe(0);
    });

    it('empty array returns 0', () => {
      expect(StatisticsUtils.variance([])).toBe(0);
    });
  });

  // ─── stddev ────────────────────────────────────────────────────────

  describe('stddev', () => {
    it('correct sample standard deviation', () => {
      const data = [2, 4, 4, 4, 5, 5, 7, 9];
      expect(StatisticsUtils.stddev(data)).toBeCloseTo(Math.sqrt(32 / 7), 8);
    });

    it('population stddev is smaller than sample for same data', () => {
      const data = [1, 2, 3, 4, 5];
      expect(StatisticsUtils.stddev(data, true)).toBeLessThan(StatisticsUtils.stddev(data));
    });
  });

  // ─── percentile ────────────────────────────────────────────────────

  describe('percentile', () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

    it('0th percentile returns first element', () => {
      expect(StatisticsUtils.percentile(sorted, 0)).toBe(1);
    });

    it('100th percentile returns last element', () => {
      expect(StatisticsUtils.percentile(sorted, 1)).toBe(10);
    });

    it('50th percentile (median) for even array', () => {
      // index = 0.5 * 9 = 4.5 => interpolate between sorted[4]=5 and sorted[5]=6
      expect(StatisticsUtils.percentile(sorted, 0.5)).toBeCloseTo(5.5, 10);
    });

    it('interpolation between elements', () => {
      // p=0.25: index = 0.25*9 = 2.25 => 3*0.75 + 4*0.25 = 3.25
      expect(StatisticsUtils.percentile(sorted, 0.25)).toBeCloseTo(3.25, 10);
    });

    it('empty array returns 0', () => {
      expect(StatisticsUtils.percentile([], 0.5)).toBe(0);
    });
  });

  // ─── median ────────────────────────────────────────────────────────

  describe('median', () => {
    it('odd-length array returns middle element', () => {
      expect(StatisticsUtils.median([3, 1, 2])).toBeCloseTo(2, 10);
    });

    it('even-length array returns average of two middle elements', () => {
      expect(StatisticsUtils.median([4, 1, 3, 2])).toBeCloseTo(2.5, 10);
    });

    it('empty array returns 0', () => {
      expect(StatisticsUtils.median([])).toBe(0);
    });
  });

  // ─── skewness ──────────────────────────────────────────────────────

  describe('skewness', () => {
    it('symmetric data produces skewness close to 0', () => {
      // Symmetric: [-2, -1, 0, 1, 2]
      const data = [-2, -1, 0, 1, 2];
      expect(StatisticsUtils.skewness(data)).toBeCloseTo(0, 5);
    });

    it('right-skewed data produces positive skewness', () => {
      // Right-skewed: many small values, few large values
      const data = [1, 1, 1, 2, 2, 3, 10, 20, 50];
      expect(StatisticsUtils.skewness(data)).toBeGreaterThan(0);
    });

    it('fewer than 3 elements returns 0', () => {
      expect(StatisticsUtils.skewness([1, 2])).toBe(0);
    });

    it('all identical values returns 0', () => {
      expect(StatisticsUtils.skewness([5, 5, 5, 5])).toBe(0);
    });
  });

  // ─── kurtosis ──────────────────────────────────────────────────────

  describe('kurtosis', () => {
    it('normal-like data produces kurtosis close to 0', () => {
      // Generate pseudo-normal data via simple aggregation
      const data: number[] = [];
      for (let i = 0; i < 1000; i++) {
        // Sum of 12 uniform [0,1) - 6 approximates N(0,1)
        let sum = 0;
        for (let j = 0; j < 12; j++) {
          sum += ((i * 1664525 + j * 1013904223) & 0xFFFFFFFF) / 0xFFFFFFFF;
        }
        data.push(sum - 6);
      }
      // Excess kurtosis of normal is 0; with 1000 samples allow some tolerance
      const k = StatisticsUtils.kurtosis(data);
      expect(Math.abs(k)).toBeLessThan(1.5);
    });

    it('heavy-tailed data produces positive kurtosis', () => {
      // Data with extreme outliers
      const data = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100, -100];
      expect(StatisticsUtils.kurtosis(data)).toBeGreaterThan(0);
    });

    it('fewer than 4 elements returns 0', () => {
      expect(StatisticsUtils.kurtosis([1, 2, 3])).toBe(0);
    });
  });

  // ─── confidenceInterval ────────────────────────────────────────────

  describe('confidenceInterval', () => {
    it('90% CI excludes top and bottom 5%', () => {
      const data = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
      const ci = StatisticsUtils.confidenceInterval(data, 0.9);
      // 5th percentile of 1..100 ≈ 5.95, 95th ≈ 95.05
      expect(ci.lower).toBeLessThan(10);
      expect(ci.upper).toBeGreaterThan(90);
      expect(ci.lower).toBeLessThan(ci.upper);
    });

    it('95% CI is wider than 90% CI', () => {
      const data = Array.from({ length: 100 }, (_, i) => i + 1);
      const ci90 = StatisticsUtils.confidenceInterval(data, 0.9);
      const ci95 = StatisticsUtils.confidenceInterval(data, 0.95);
      expect(ci95.upper - ci95.lower).toBeGreaterThan(ci90.upper - ci90.lower);
    });

    it('empty array returns {0, 0}', () => {
      const ci = StatisticsUtils.confidenceInterval([], 0.95);
      expect(ci.lower).toBe(0);
      expect(ci.upper).toBe(0);
    });
  });

  // ─── bootstrapResample ─────────────────────────────────────────────

  describe('bootstrapResample', () => {
    it('returns correct length', () => {
      const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const result = StatisticsUtils.bootstrapResample(data, 3, 15, 42);
      expect(result.length).toBe(15);
    });

    it('deterministic with same seed', () => {
      const data = [10, 20, 30, 40, 50];
      const r1 = StatisticsUtils.bootstrapResample(data, 2, 10, 123);
      const r2 = StatisticsUtils.bootstrapResample(data, 2, 10, 123);
      expect(r1).toEqual(r2);
    });

    it('different seeds produce different results', () => {
      const data = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
      const r1 = StatisticsUtils.bootstrapResample(data, 2, 10, 111);
      const r2 = StatisticsUtils.bootstrapResample(data, 2, 10, 999);
      expect(r1).not.toEqual(r2);
    });

    it('empty data returns empty array', () => {
      const result = StatisticsUtils.bootstrapResample([], 3, 10, 42);
      expect(result).toEqual([]);
    });

    it('all elements come from original data', () => {
      const data = [10, 20, 30];
      const result = StatisticsUtils.bootstrapResample(data, 1, 20, 42);
      for (const val of result) {
        expect(data).toContain(val);
      }
    });
  });

  // ─── covariance ────────────────────────────────────────────────────

  describe('covariance', () => {
    it('perfect positive relationship gives positive covariance', () => {
      const x = [1, 2, 3, 4, 5];
      const y = [2, 4, 6, 8, 10]; // y = 2x
      expect(StatisticsUtils.covariance(x, y)).toBeGreaterThan(0);
    });

    it('independent-like data gives covariance near 0', () => {
      // Alternating pattern that is roughly uncorrelated
      const x = [1, 2, 3, 4, 5, 6, 7, 8];
      const y = [5, 3, 5, 3, 5, 3, 5, 3]; // oscillating, no trend
      expect(Math.abs(StatisticsUtils.covariance(x, y))).toBeLessThan(1);
    });

    it('single element returns 0', () => {
      expect(StatisticsUtils.covariance([1], [2])).toBe(0);
    });
  });

  // ─── correlation ───────────────────────────────────────────────────

  describe('correlation', () => {
    it('perfect positive correlation returns 1.0', () => {
      const x = [1, 2, 3, 4, 5];
      const y = [10, 20, 30, 40, 50]; // y = 10x
      expect(StatisticsUtils.correlation(x, y)).toBeCloseTo(1.0, 8);
    });

    it('perfect negative correlation returns -1.0', () => {
      const x = [1, 2, 3, 4, 5];
      const y = [50, 40, 30, 20, 10]; // y = -10x + 60
      expect(StatisticsUtils.correlation(x, y)).toBeCloseTo(-1.0, 8);
    });

    it('independent data returns correlation near 0', () => {
      const x = [1, 2, 3, 4, 5, 6, 7, 8];
      const y = [5, 3, 5, 3, 5, 3, 5, 3];
      expect(Math.abs(StatisticsUtils.correlation(x, y))).toBeLessThan(0.3);
    });

    it('zero stddev returns 0', () => {
      const x = [5, 5, 5];
      const y = [1, 2, 3];
      expect(StatisticsUtils.correlation(x, y)).toBe(0);
    });
  });
});

// ─── StressTester ────────────────────────────────────────────────────────────

describe('StressTester', () => {
  // ─── flashCrash ────────────────────────────────────────────────────

  describe('flashCrash', () => {
    it('creates crash candle at correct position with volume spike', () => {
      const candles = makeCandles(100);
      const scenario = StressTester.flashCrash(30, 10);
      const stressed = scenario.apply(candles);

      const crashIdx = Math.floor(100 / 2); // 50
      const originalClose = candles[crashIdx].close;
      const expectedBottom = originalClose * 0.7;

      expect(stressed[crashIdx].close).toBeCloseTo(expectedBottom, 5);
      expect(stressed[crashIdx].low).toBeCloseTo(expectedBottom, 5);
      expect(stressed[crashIdx].volume).toBeCloseTo(candles[crashIdx].volume * 5, 5);
    });

    it('recovery candles show increasing prices', () => {
      const candles = makeCandles(100);
      const scenario = StressTester.flashCrash(30, 10);
      const stressed = scenario.apply(candles);

      const crashIdx = Math.floor(100 / 2);
      // Each recovery candle should have higher close than previous
      for (let i = 1; i < 10; i++) {
        expect(stressed[crashIdx + i].close).toBeGreaterThan(stressed[crashIdx + i - 1].close);
      }
    });

    it('too-short candle array returns copy unchanged', () => {
      const candles = makeCandles(5); // Less than recoveryCandles(10) + 2
      const scenario = StressTester.flashCrash(30, 10);
      const stressed = scenario.apply(candles);

      expect(stressed.length).toBe(candles.length);
      for (let i = 0; i < candles.length; i++) {
        expect(stressed[i].close).toBe(candles[i].close);
        expect(stressed[i].volume).toBe(candles[i].volume);
      }
    });

    it('does not modify original candles', () => {
      const candles = makeCandles(100);
      const originalCloses = candles.map(c => c.close);
      const scenario = StressTester.flashCrash(30, 10);
      scenario.apply(candles);

      // Original should be unchanged
      for (let i = 0; i < candles.length; i++) {
        expect(candles[i].close).toBe(originalCloses[i]);
      }
    });

    it('uses custom drop percent and recovery candles', () => {
      const candles = makeCandles(100);
      const scenario = StressTester.flashCrash(50, 5);
      const stressed = scenario.apply(candles);

      const crashIdx = Math.floor(100 / 2);
      const originalClose = candles[crashIdx].close;
      const expectedBottom = originalClose * 0.5;

      expect(stressed[crashIdx].close).toBeCloseTo(expectedBottom, 5);
      expect(scenario.name).toBe('flash_crash');
      expect(scenario.description).toContain('50%');
      expect(scenario.description).toContain('5-candle');
    });
  });

  // ─── prolongedDrawdown ─────────────────────────────────────────────

  describe('prolongedDrawdown', () => {
    it('prices decline cumulatively', () => {
      const candles = makeCandles(200);
      const scenario = StressTester.prolongedDrawdown(-0.002, 50);
      const stressed = scenario.apply(candles);

      const startIdx = Math.floor(200 / 3);
      // After 50 candles of -0.2% drift, price should be lower
      const originalClose = candles[startIdx + 49].close;
      const stressedClose = stressed[startIdx + 49].close;
      expect(stressedClose).toBeLessThan(originalClose);
    });

    it('cumulative factor compounds correctly', () => {
      const candles = makeCandles(200, 100, 1000);
      const drift = -0.01;
      const duration = 20;
      const scenario = StressTester.prolongedDrawdown(drift, duration);
      const stressed = scenario.apply(candles);

      const startIdx = Math.floor(200 / 3);
      // After 1 candle: factor = 0.99; after 20 candles: factor = 0.99^20
      const expectedFactor = Math.pow(1 + drift, duration);
      const ratio = stressed[startIdx + duration - 1].close / candles[startIdx + duration - 1].close;
      expect(ratio).toBeCloseTo(expectedFactor, 5);
    });

    it('too-short array returns copy unchanged', () => {
      const candles = makeCandles(10);
      const scenario = StressTester.prolongedDrawdown(-0.002, 50);
      const stressed = scenario.apply(candles);

      expect(stressed.length).toBe(candles.length);
      for (let i = 0; i < candles.length; i++) {
        expect(stressed[i].close).toBe(candles[i].close);
      }
    });
  });

  // ─── volatilitySpike ───────────────────────────────────────────────

  describe('volatilitySpike', () => {
    it('high-low range increases by multiplier', () => {
      const candles = makeCandles(100, 100, 1000);
      const multiplier = 3;
      const scenario = StressTester.volatilitySpike(multiplier, 20);
      const stressed = scenario.apply(candles);

      const startIdx = Math.floor(100 / 2);
      for (let i = 0; i < 20 && startIdx + i < stressed.length; i++) {
        const origRange = candles[startIdx + i].high - candles[startIdx + i].low;
        const stressedRange = stressed[startIdx + i].high - stressed[startIdx + i].low;
        expect(stressedRange).toBeCloseTo(origRange * multiplier, 5);
      }
    });

    it('volume also increases by multiplier', () => {
      const candles = makeCandles(100, 100, 1000);
      const multiplier = 4;
      const scenario = StressTester.volatilitySpike(multiplier, 10);
      const stressed = scenario.apply(candles);

      const startIdx = Math.floor(100 / 2);
      for (let i = 0; i < 10; i++) {
        expect(stressed[startIdx + i].volume).toBeCloseTo(candles[startIdx + i].volume * multiplier, 5);
      }
    });
  });

  // ─── liquidityDrought ──────────────────────────────────────────────

  describe('liquidityDrought', () => {
    it('volume drops to specified multiplier', () => {
      const candles = makeCandles(100, 100, 1000);
      const volumeMult = 0.1;
      const scenario = StressTester.liquidityDrought(volumeMult, 30);
      const stressed = scenario.apply(candles);

      const startIdx = Math.floor(100 / 2);
      for (let i = 0; i < 30 && startIdx + i < stressed.length; i++) {
        expect(stressed[startIdx + i].volume).toBeCloseTo(candles[startIdx + i].volume * volumeMult, 5);
      }
    });

    it('spread widens during drought', () => {
      const candles = makeCandles(100, 100, 1000);
      const scenario = StressTester.liquidityDrought(0.1, 20);
      const stressed = scenario.apply(candles);

      const startIdx = Math.floor(100 / 2);
      for (let i = 0; i < 20 && startIdx + i < stressed.length; i++) {
        const origRange = candles[startIdx + i].high - candles[startIdx + i].low;
        const stressedRange = stressed[startIdx + i].high - stressed[startIdx + i].low;
        expect(stressedRange).toBeGreaterThan(origRange);
      }
    });
  });

  // ─── custom ────────────────────────────────────────────────────────

  describe('custom', () => {
    it('applies arbitrary transform function', () => {
      const candles = makeCandles(50);
      const scenario = StressTester.custom(
        'double_volume',
        'Double all volume',
        (c) => c.map(candle => ({ ...candle, volume: candle.volume * 2 })),
      );

      const stressed = scenario.apply(candles);
      expect(scenario.name).toBe('double_volume');
      expect(scenario.description).toBe('Double all volume');
      for (let i = 0; i < candles.length; i++) {
        expect(stressed[i].volume).toBe(candles[i].volume * 2);
      }
    });
  });

  // ─── computeImpact ─────────────────────────────────────────────────

  describe('computeImpact', () => {
    it('correct percentage impact calculation', () => {
      const original = { totalReturn: 20, maxDrawdown: 10, sharpeRatio: 1.5 };
      const stressed = { totalReturn: 10, maxDrawdown: 20, sharpeRatio: 0.75 };
      const impact = StressTester.computeImpact(original, stressed);

      // returnImpact: (10 - 20) / |20| * 100 = -50%
      expect(impact.returnImpact).toBeCloseTo(-50, 5);
      // drawdownImpact: (20 - 10) / |10| * 100 = 100%
      expect(impact.drawdownImpact).toBeCloseTo(100, 5);
      // sharpeImpact: (0.75 - 1.5) / |1.5| * 100 = -50%
      expect(impact.sharpeImpact).toBeCloseTo(-50, 5);
    });

    it('handles zero original values gracefully', () => {
      const original = { totalReturn: 0, maxDrawdown: 0, sharpeRatio: 0 };
      const stressed = { totalReturn: -5, maxDrawdown: 15, sharpeRatio: -0.5 };
      const impact = StressTester.computeImpact(original, stressed);

      // When original is 0, safeDiv returns 0
      expect(impact.returnImpact).toBe(0);
      expect(impact.drawdownImpact).toBe(0);
      expect(impact.sharpeImpact).toBe(0);
    });

    it('no change produces zero impact', () => {
      const metrics = { totalReturn: 15, maxDrawdown: 8, sharpeRatio: 2.0 };
      const impact = StressTester.computeImpact(metrics, metrics);
      expect(impact.returnImpact).toBeCloseTo(0, 5);
      expect(impact.drawdownImpact).toBeCloseTo(0, 5);
      expect(impact.sharpeImpact).toBeCloseTo(0, 5);
    });

    it('handles negative original values correctly', () => {
      const original = { totalReturn: -10, maxDrawdown: 25, sharpeRatio: -0.5 };
      const stressed = { totalReturn: -20, maxDrawdown: 50, sharpeRatio: -1.0 };
      const impact = StressTester.computeImpact(original, stressed);

      // returnImpact: (-20 - (-10)) / |-10| * 100 = -100%
      expect(impact.returnImpact).toBeCloseTo(-100, 5);
      // drawdownImpact: (50 - 25) / |25| * 100 = 100%
      expect(impact.drawdownImpact).toBeCloseTo(100, 5);
      // sharpeImpact: (-1.0 - (-0.5)) / |-0.5| * 100 = -100%
      expect(impact.sharpeImpact).toBeCloseTo(-100, 5);
    });
  });
});
