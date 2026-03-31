import { describe, it, expect, beforeEach } from 'vitest';
import { CointegrationEngine } from '../strategies/cointegration';

// Simple seeded pseudo-random number generator (Mulberry32)
function seededRng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Helper: generate a random walk
function generateRandomWalk(length: number, rng: () => number, start = 100): number[] {
  const series = [start];
  for (let i = 1; i < length; i++) {
    series.push(series[i - 1] + (rng() - 0.5) * 2);
  }
  return series;
}

// Helper: generate a mean-reverting (stationary) series
function generateMeanReverting(length: number, rng: () => number, phi = 0.8): number[] {
  const series = [0];
  for (let i = 1; i < length; i++) {
    series.push(phi * series[i - 1] + (rng() - 0.5) * 2);
  }
  return series;
}

// Helper: generate a cointegrated pair
// priceX is a random walk, priceY = hedgeRatio * priceX + intercept + stationary_noise
function generateCointegratedPair(
  length: number,
  rng: () => number,
  hedgeRatio = 2.0,
  intercept = 5.0
): { priceX: number[]; priceY: number[] } {
  const priceX = generateRandomWalk(length, rng, 100);
  const priceY: number[] = [];
  let noise = 0;
  for (let i = 0; i < length; i++) {
    // Mean-reverting noise around the equilibrium
    noise = 0.7 * noise + (rng() - 0.5) * 1.5;
    priceY.push(hedgeRatio * priceX[i] + intercept + noise);
  }
  return { priceX, priceY };
}

describe('CointegrationEngine', () => {
  let engine: CointegrationEngine;

  beforeEach(() => {
    engine = new CointegrationEngine();
  });

  describe('olsRegression()', () => {
    it('computes exact slope and intercept for perfect linear relationship', () => {
      // y = 3x + 2
      const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const y = x.map(xi => 3 * xi + 2);

      const result = engine.olsRegression(y, x);
      expect(result.slope).toBeCloseTo(3.0, 10);
      expect(result.intercept).toBeCloseTo(2.0, 10);
    });

    it('produces residuals near zero for perfect fit', () => {
      const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const y = x.map(xi => 2 * xi + 1);

      const result = engine.olsRegression(y, x);
      for (const r of result.residuals) {
        expect(Math.abs(r)).toBeLessThan(1e-10);
      }
    });

    it('returns zeros for insufficient data (< 2)', () => {
      const result = engine.olsRegression([5], [3]);
      expect(result.slope).toBe(0);
      expect(result.intercept).toBe(0);
      expect(result.residuals).toEqual([]);
    });

    it('returns zeros for empty arrays', () => {
      const result = engine.olsRegression([], []);
      expect(result.slope).toBe(0);
      expect(result.intercept).toBe(0);
      expect(result.residuals).toEqual([]);
    });

    it('handles different length arrays (uses shorter)', () => {
      const x = [1, 2, 3, 4, 5];
      const y = [3, 5, 7]; // y = 2x + 1, but only 3 points
      const result = engine.olsRegression(y, x);
      expect(result.slope).toBeCloseTo(2.0, 10);
      expect(result.intercept).toBeCloseTo(1.0, 10);
      expect(result.residuals.length).toBe(3);
    });

    it('computes approximate slope for noisy linear relationship', () => {
      const rng = seededRng(42);
      const x: number[] = [];
      const y: number[] = [];
      for (let i = 0; i < 200; i++) {
        const xi = i;
        x.push(xi);
        y.push(2.5 * xi + 10 + (rng() - 0.5) * 5);
      }

      const result = engine.olsRegression(y, x);
      expect(result.slope).toBeCloseTo(2.5, 0);
      expect(result.intercept).toBeCloseTo(10, 0);
    });
  });

  describe('adfTest()', () => {
    it('detects stationary series as stationary', () => {
      // Generate a strongly mean-reverting series with large sample
      const rng = seededRng(1234);
      const series = generateMeanReverting(500, rng, 0.5); // phi=0.5: strong mean reversion

      const result = engine.adfTest(series);
      expect(result.isStationary).toBe(true);
      expect(result.testStatistic).toBeLessThan(result.criticalValue5);
    });

    it('detects random walk as non-stationary (usually)', () => {
      const rng = seededRng(5678);
      const series = generateRandomWalk(500, rng);

      const result = engine.adfTest(series);
      // Random walk should have test statistic above critical value
      // (i.e., fail to reject unit root null)
      expect(result.isStationary).toBe(false);
    });

    it('returns not stationary for very short series (< 10)', () => {
      const result = engine.adfTest([1, 2, 3, 4, 5]);
      expect(result.isStationary).toBe(false);
      expect(result.testStatistic).toBe(0);
      expect(result.criticalValue5).toBe(-2.86);
    });

    it('has critical value of -2.86 at 5% level', () => {
      const rng = seededRng(100);
      const series = generateMeanReverting(100, rng);
      const result = engine.adfTest(series);
      expect(result.criticalValue5).toBe(-2.86);
    });

    it('returns more negative test statistic for strongly stationary series', () => {
      const rng1 = seededRng(2222);
      const strong = generateMeanReverting(500, rng1, 0.3); // very strong mean reversion

      const rng2 = seededRng(3333);
      const weak = generateMeanReverting(500, rng2, 0.95); // weak mean reversion

      const strongResult = engine.adfTest(strong);
      const weakResult = engine.adfTest(weak);

      // Strongly stationary should have more negative test statistic
      expect(strongResult.testStatistic).toBeLessThan(weakResult.testStatistic);
    });
  });

  describe('testCointegration()', () => {
    it('detects cointegrated pair as cointegrated', () => {
      const rng = seededRng(7777);
      const { priceX, priceY } = generateCointegratedPair(500, rng, 2.0, 5.0);

      const result = engine.testCointegration(priceY, priceX);
      expect(result.isCointegrated).toBe(true);
      expect(result.testStatistic).toBeLessThan(result.criticalValue);
    });

    it('detects non-cointegrated pair as non-cointegrated', () => {
      // Construct Y = 1.5*X + 10 + random_walk_error
      // OLS residuals will approximate the random_walk_error, which is non-stationary
      const rngX = seededRng(1111);
      const rngErr = seededRng(2222);
      const n = 500;
      const priceX: number[] = [100];
      const errorRW: number[] = [0];
      for (let i = 1; i < n; i++) {
        priceX.push(priceX[i - 1] + (rngX() - 0.5) * 2);
        errorRW.push(errorRW[i - 1] + (rngErr() - 0.5) * 4); // large random walk error
      }
      const priceY = priceX.map((x, i) => 1.5 * x + 10 + errorRW[i]);

      const result = engine.testCointegration(priceY, priceX);
      expect(result.isCointegrated).toBe(false);
    });

    it('returns correct hedge ratio for known relationship', () => {
      const rng = seededRng(8888);
      const { priceX, priceY } = generateCointegratedPair(500, rng, 2.0, 5.0);

      const result = engine.testCointegration(priceY, priceX);
      // Hedge ratio should be approximately 2.0
      expect(result.hedgeRatio).toBeCloseTo(2.0, 0);
    });

    it('returns spread statistics', () => {
      const rng = seededRng(9999);
      const { priceX, priceY } = generateCointegratedPair(200, rng);

      const result = engine.testCointegration(priceY, priceX);
      expect(typeof result.spreadMean).toBe('number');
      expect(typeof result.spreadStd).toBe('number');
      expect(result.spreadStd).toBeGreaterThanOrEqual(0);
      expect(typeof result.currentZScore).toBe('number');
    });

    it('returns default pair names Y/X', () => {
      const rng = seededRng(4444);
      const { priceX, priceY } = generateCointegratedPair(100, rng);

      const result = engine.testCointegration(priceY, priceX);
      expect(result.pair).toEqual(['Y', 'X']);
    });

    it('returns finite half-life for cointegrated pair', () => {
      const rng = seededRng(5555);
      const { priceX, priceY } = generateCointegratedPair(500, rng, 2.0, 5.0);

      const result = engine.testCointegration(priceY, priceX);
      expect(result.halfLife).toBeGreaterThan(0);
      expect(result.halfLife).toBeLessThan(Infinity);
    });
  });

  describe('testPair()', () => {
    it('sets correct pair names', () => {
      const rng = seededRng(6666);
      const { priceX, priceY } = generateCointegratedPair(100, rng);

      const result = engine.testPair('BTC', priceY, 'ETH', priceX);
      expect(result.pair).toEqual(['BTC', 'ETH']);
    });

    it('produces same statistics as testCointegration', () => {
      const rng = seededRng(7070);
      const { priceX, priceY } = generateCointegratedPair(200, rng);

      const generic = engine.testCointegration(priceY, priceX);
      const named = engine.testPair('A', priceY, 'B', priceX);

      expect(named.hedgeRatio).toBeCloseTo(generic.hedgeRatio, 10);
      expect(named.testStatistic).toBeCloseTo(generic.testStatistic, 10);
      expect(named.halfLife).toBeCloseTo(generic.halfLife, 10);
    });
  });

  describe('calculateHalfLife()', () => {
    it('returns finite positive half-life for mean-reverting series', () => {
      const rng = seededRng(1010);
      const series = generateMeanReverting(500, rng, 0.7);

      const halfLife = engine.calculateHalfLife(series);
      expect(halfLife).toBeGreaterThan(0);
      expect(halfLife).toBeLessThan(Infinity);
    });

    it('returns Infinity for non-mean-reverting (explosive) series', () => {
      // Exponentially growing series: diff = 0.02 * lagged, so phi > 0 => Infinity
      const series: number[] = [100];
      for (let i = 1; i < 200; i++) {
        series.push(series[i - 1] * 1.02);
      }

      const halfLife = engine.calculateHalfLife(series);
      expect(halfLife).toBe(Infinity);
    });

    it('returns Infinity for very short series (< 3)', () => {
      expect(engine.calculateHalfLife([1, 2])).toBe(Infinity);
      expect(engine.calculateHalfLife([1])).toBe(Infinity);
      expect(engine.calculateHalfLife([])).toBe(Infinity);
    });

    it('returns shorter half-life for more strongly mean-reverting series', () => {
      const rng1 = seededRng(3030);
      const strong = generateMeanReverting(500, rng1, 0.3); // very strong

      const rng2 = seededRng(4040);
      const moderate = generateMeanReverting(500, rng2, 0.8); // moderate

      const strongHL = engine.calculateHalfLife(strong);
      const moderateHL = engine.calculateHalfLife(moderate);

      expect(strongHL).toBeLessThan(moderateHL);
      expect(strongHL).toBeGreaterThan(0);
      expect(moderateHL).toBeGreaterThan(0);
    });
  });

  describe('rankPairs()', () => {
    it('returns all pairs sorted by score', () => {
      const rng = seededRng(5050);
      const prices = new Map<string, number[]>();
      prices.set('A', generateRandomWalk(200, rng));
      prices.set('B', generateRandomWalk(200, seededRng(6060)));
      prices.set('C', generateRandomWalk(200, seededRng(7070)));

      const rankings = engine.rankPairs(prices);

      // 3 assets => 3 pairs: (A,B), (A,C), (B,C)
      expect(rankings.length).toBe(3);

      // Should be sorted by score descending
      for (let i = 1; i < rankings.length; i++) {
        expect(rankings[i - 1].score).toBeGreaterThanOrEqual(rankings[i].score);
      }
    });

    it('ranks cointegrated pairs higher than non-cointegrated', () => {
      const rng1 = seededRng(8080);
      const { priceX: coinX, priceY: coinY } = generateCointegratedPair(500, rng1, 2.0, 5.0);

      const rng2 = seededRng(9090);
      const independent = generateRandomWalk(500, rng2, 50);

      const prices = new Map<string, number[]>();
      prices.set('COIN_Y', coinY);
      prices.set('COIN_X', coinX);
      prices.set('INDEP', independent);

      const rankings = engine.rankPairs(prices);

      // The cointegrated pair should rank highest
      const topPair = rankings[0].pair;
      const hasCoinPair = (
        (topPair[0] === 'COIN_Y' && topPair[1] === 'COIN_X') ||
        (topPair[0] === 'COIN_X' && topPair[1] === 'COIN_Y')
      );
      expect(hasCoinPair).toBe(true);
    });

    it('returns correct pair names', () => {
      const rng = seededRng(1212);
      const prices = new Map<string, number[]>();
      prices.set('BTC', generateRandomWalk(100, rng));
      prices.set('ETH', generateRandomWalk(100, seededRng(1313)));

      const rankings = engine.rankPairs(prices);
      expect(rankings.length).toBe(1);
      expect(rankings[0].pair).toEqual(['BTC', 'ETH']);
    });

    it('returns empty array for less than 2 assets', () => {
      const prices = new Map<string, number[]>();
      prices.set('BTC', [100, 101, 102]);
      expect(engine.rankPairs(prices)).toEqual([]);
    });

    it('includes hedgeRatio in rankings', () => {
      const rng = seededRng(1414);
      const prices = new Map<string, number[]>();
      prices.set('A', generateRandomWalk(100, rng));
      prices.set('B', generateRandomWalk(100, seededRng(1515)));

      const rankings = engine.rankPairs(prices);
      expect(typeof rankings[0].hedgeRatio).toBe('number');
    });
  });

  describe('getSpreadZScore()', () => {
    it('returns correct z-score', () => {
      // Create a known spread: spread = Y - 2*X - 1
      // All spreads are the same value = 0 => std = 0 => z-score = 0
      const priceX = [10, 20, 30, 40, 50];
      const priceY = [21, 41, 61, 81, 101]; // Y = 2*X + 1

      const zScore = engine.getSpreadZScore(priceY, priceX, 2, 1);
      // All spreads are 0, std is 0, should return 0
      expect(zScore).toBe(0);
    });

    it('returns 0 for empty priceY', () => {
      expect(engine.getSpreadZScore([], [1, 2, 3], 1, 0)).toBe(0);
    });

    it('returns 0 for empty priceX', () => {
      expect(engine.getSpreadZScore([1, 2, 3], [], 1, 0)).toBe(0);
    });

    it('returns non-zero z-score for spread deviating from mean', () => {
      // Spread = Y - 1.0 * X - 0
      // Create X and Y where last spread deviates from mean
      const priceX = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
      const priceY = [100, 100, 100, 100, 100, 100, 100, 100, 100, 110];
      // Spread = [0, 0, 0, 0, 0, 0, 0, 0, 0, 10]
      // Mean spread ~ 1, std ~ 3.16
      // Last spread = 10, z = (10 - 1) / std

      const zScore = engine.getSpreadZScore(priceY, priceX, 1, 0);
      expect(zScore).toBeGreaterThan(0);
      expect(Math.abs(zScore)).toBeGreaterThan(1); // should be significantly positive
    });

    it('uses hedgeRatio and intercept correctly', () => {
      // Y = hedgeRatio * X + intercept + spread
      // If hedgeRatio = 2, intercept = 5:
      // spread_i = Y_i - 2*X_i - 5
      const priceX = [10, 20, 30, 40, 50];
      const priceY = [25, 45, 65, 85, 110]; // expected: 25, 45, 65, 85, 105 => spread = [0,0,0,0,5]

      const zScore = engine.getSpreadZScore(priceY, priceX, 2, 5);
      // Spreads: 25-20-5=0, 45-40-5=0, 65-60-5=0, 85-80-5=0, 110-100-5=5
      // Mean = 1, std = sqrt(sum_sq_dev / 4)
      expect(zScore).toBeGreaterThan(0);
    });
  });

  describe('hedge ratio accuracy', () => {
    it('recovers approximate hedge ratio for known cointegrated pair', () => {
      const rng = seededRng(11111);
      const { priceX, priceY } = generateCointegratedPair(1000, rng, 1.5, 10);

      const result = engine.testCointegration(priceY, priceX);
      expect(result.hedgeRatio).toBeCloseTo(1.5, 0);
    });
  });
});
