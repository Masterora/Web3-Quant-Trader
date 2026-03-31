import { describe, it, expect, beforeEach } from 'vitest';
import { PairSelector, PairCandidate } from '../alpha/pair-selector';
import { CorrelationMatrixCalculator } from '../risk/correlation-matrix';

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

// Helper: generate a cointegrated pair
// priceX is a random walk, priceY = hedgeRatio * priceX + intercept + stationary_noise
function generateCointegratedPair(
  length: number,
  rng: () => number,
  hedgeRatio = 2.0,
  intercept = 5.0,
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

// Helper: generate a mean-reverting spread
function generateMeanRevertingSpread(length: number, rng: () => number, phi = 0.7): number[] {
  const series = [0];
  for (let i = 1; i < length; i++) {
    series.push(phi * series[i - 1] + (rng() - 0.5) * 2);
  }
  return series;
}

// Helper: generate a trending (non-stationary) series
function generateTrendingSeries(length: number, drift = 0.1, start = 0): number[] {
  const series: number[] = [start];
  for (let i = 1; i < length; i++) {
    series.push(series[i - 1] + drift);
  }
  return series;
}

describe('PairSelector', () => {
  let selector: PairSelector;

  beforeEach(() => {
    selector = new PairSelector({ minDataPoints: 20 });
  });

  describe('rankPairs()', () => {
    it('returns empty for single symbol', () => {
      const priceSeries = new Map<string, number[]>();
      priceSeries.set('BTC', generateRandomWalk(100, seededRng(42)));

      const result = selector.rankPairs(priceSeries);
      expect(result).toEqual([]);
    });

    it('returns candidates sorted by score', () => {
      const rng1 = seededRng(100);
      const { priceX, priceY } = generateCointegratedPair(200, rng1);
      const independent = generateRandomWalk(200, seededRng(999), 50);

      const priceSeries = new Map<string, number[]>();
      priceSeries.set('A', priceY);
      priceSeries.set('B', priceX);
      priceSeries.set('C', independent);

      const result = selector.rankPairs(priceSeries);
      // 3 assets => 3 pairs
      expect(result.length).toBe(3);

      // Should be sorted by score descending
      for (let i = 1; i < result.length; i++) {
        expect(result[i - 1].score).toBeGreaterThanOrEqual(result[i].score);
      }
    });

    it('skips pairs with insufficient data', () => {
      const priceSeries = new Map<string, number[]>();
      priceSeries.set('A', [100, 101, 102]); // only 3 data points
      priceSeries.set('B', [200, 201, 202]); // only 3 data points

      // minDataPoints is 20
      const result = selector.rankPairs(priceSeries);
      expect(result.length).toBe(0);
    });

    it('handles two cointegrated series', () => {
      const rng = seededRng(7777);
      const { priceX, priceY } = generateCointegratedPair(500, rng, 2.0, 5.0);

      const priceSeries = new Map<string, number[]>();
      priceSeries.set('COIN_Y', priceY);
      priceSeries.set('COIN_X', priceX);

      const result = selector.rankPairs(priceSeries);
      expect(result.length).toBe(1);

      const pair = result[0];
      expect(pair.pairA).toBe('COIN_Y');
      expect(pair.pairB).toBe('COIN_X');
      // Cointegrated pair should have high correlation
      expect(Math.abs(pair.correlation)).toBeGreaterThan(0.5);
    });

    it('handles independent random series', () => {
      const priceSeries = new Map<string, number[]>();
      priceSeries.set('A', generateRandomWalk(200, seededRng(111)));
      priceSeries.set('B', generateRandomWalk(200, seededRng(222)));

      const result = selector.rankPairs(priceSeries);
      expect(result.length).toBe(1);
      // Independent series are unlikely to be eligible
      // (may or may not be eligible depending on random walk, but we test it runs)
      expect(typeof result[0].score).toBe('number');
      expect(typeof result[0].eligible).toBe('boolean');
    });

    it('returns correct pair names in all candidates', () => {
      const priceSeries = new Map<string, number[]>();
      priceSeries.set('BTC', generateRandomWalk(100, seededRng(300)));
      priceSeries.set('ETH', generateRandomWalk(100, seededRng(400)));
      priceSeries.set('SOL', generateRandomWalk(100, seededRng(500)));

      const result = selector.rankPairs(priceSeries);
      expect(result.length).toBe(3);

      const pairNames = result.map(r => `${r.pairA}-${r.pairB}`);
      expect(pairNames).toContain('BTC-ETH');
      expect(pairNames).toContain('BTC-SOL');
      expect(pairNames).toContain('ETH-SOL');
    });
  });

  describe('analyzePair()', () => {
    it('computes correlation correctly', () => {
      // Perfectly correlated series
      const seriesA = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190,
        200, 210, 220, 230, 240, 250, 260, 270, 280, 290, 300];
      const seriesB = seriesA.map(v => v * 2);

      const result = selector.analyzePair('A', 'B', seriesA, seriesB);
      expect(result.correlation).toBeCloseTo(1.0, 5);
    });

    it('computes spread statistics', () => {
      const rng = seededRng(3333);
      const { priceX, priceY } = generateCointegratedPair(200, rng);

      const result = selector.analyzePair('A', 'B', priceY, priceX);
      expect(typeof result.spreadMean).toBe('number');
      expect(typeof result.spreadStdDev).toBe('number');
      expect(result.spreadStdDev).toBeGreaterThanOrEqual(0);
      expect(typeof result.spreadVolatility).toBe('number');
      expect(result.spreadVolatility).toBeGreaterThanOrEqual(0);
    });

    it('eligible pair has positive score', () => {
      // Use a strongly cointegrated pair with relaxed config
      const relaxedSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.99,
        minCorrelation: 0.0,
        maxHalfLife: 10000,
        minHalfLife: 0,
      });

      const rng = seededRng(5555);
      const { priceX, priceY } = generateCointegratedPair(500, rng, 2.0, 5.0);

      const result = relaxedSelector.analyzePair('A', 'B', priceY, priceX);
      if (result.eligible) {
        expect(result.score).toBeGreaterThan(0);
      }
    });

    it('ineligible pair has zero score', () => {
      // Use a very strict config so the pair fails eligibility
      const strictSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.001, // very strict
        minCorrelation: 0.999, // extremely strict
        maxHalfLife: 2,
        minHalfLife: 1,
      });

      const rng = seededRng(4444);
      const seriesA = generateRandomWalk(100, rng);
      const seriesB = generateRandomWalk(100, seededRng(5555));

      const result = strictSelector.analyzePair('A', 'B', seriesA, seriesB);
      expect(result.eligible).toBe(false);
      expect(result.score).toBe(0);
    });

    it('low correlation marks ineligible', () => {
      const highCorrSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.99,    // very relaxed
        minCorrelation: 0.99, // very strict correlation requirement
        maxHalfLife: 100000,
        minHalfLife: 0,
      });

      // Independent random walks typically have low correlation
      const seriesA = generateRandomWalk(200, seededRng(1111));
      const seriesB = generateRandomWalk(200, seededRng(2222));

      const result = highCorrSelector.analyzePair('A', 'B', seriesA, seriesB);
      // The correlation of two independent random walks is usually far from 0.99
      if (Math.abs(result.correlation) < 0.99) {
        expect(result.eligible).toBe(false);
        expect(result.score).toBe(0);
      }
    });

    it('high p-value marks ineligible', () => {
      const strictPValueSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.001,   // extremely strict p-value
        minCorrelation: 0.0,
        maxHalfLife: 100000,
        minHalfLife: 0,
      });

      // Two independent random walks — no cointegration
      const seriesA = generateRandomWalk(200, seededRng(6666));
      const seriesB = generateRandomWalk(200, seededRng(7777));

      const result = strictPValueSelector.analyzePair('A', 'B', seriesA, seriesB);
      // Independent series should have high p-value, making them ineligible
      expect(result.cointegrationPValue).toBeGreaterThan(0.001);
      expect(result.eligible).toBe(false);
      expect(result.score).toBe(0);
    });

    it('half-life outside range marks ineligible', () => {
      // Very tight half-life range
      const tightHLSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.99,
        minCorrelation: 0.0,
        maxHalfLife: 3,   // extremely tight
        minHalfLife: 2,
      });

      const rng = seededRng(8888);
      const { priceX, priceY } = generateCointegratedPair(200, rng);

      const result = tightHLSelector.analyzePair('A', 'B', priceY, priceX);
      // The half-life is unlikely to fall exactly in [2, 3]
      if (result.halfLife < 2 || result.halfLife > 3) {
        expect(result.eligible).toBe(false);
        expect(result.score).toBe(0);
      }
    });
  });

  describe('selectTopPairs()', () => {
    it('returns only eligible pairs', () => {
      const relaxedSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.99,
        minCorrelation: 0.0,
        maxHalfLife: 100000,
        minHalfLife: 0,
      });

      const rng = seededRng(1000);
      const { priceX, priceY } = generateCointegratedPair(200, rng);
      const independent = generateRandomWalk(200, seededRng(2000), 50);

      const priceSeries = new Map<string, number[]>();
      priceSeries.set('A', priceY);
      priceSeries.set('B', priceX);
      priceSeries.set('C', independent);

      const result = relaxedSelector.selectTopPairs(priceSeries, 10);
      for (const pair of result) {
        expect(pair.eligible).toBe(true);
        expect(pair.score).toBeGreaterThan(0);
      }
    });

    it('limits to count', () => {
      const relaxedSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.99,
        minCorrelation: 0.0,
        maxHalfLife: 100000,
        minHalfLife: 0,
      });

      const priceSeries = new Map<string, number[]>();
      // Create 4 assets => 6 pairs; requesting top 2
      for (const name of ['A', 'B', 'C', 'D']) {
        priceSeries.set(name, generateRandomWalk(100, seededRng(name.charCodeAt(0) * 100)));
      }

      const result = relaxedSelector.selectTopPairs(priceSeries, 2);
      expect(result.length).toBeLessThanOrEqual(2);
    });

    it('returns empty when no eligible pairs', () => {
      const strictSelector = new PairSelector({
        minDataPoints: 20,
        maxPValue: 0.0001,
        minCorrelation: 0.9999,
        maxHalfLife: 2,
        minHalfLife: 1,
      });

      const priceSeries = new Map<string, number[]>();
      priceSeries.set('A', generateRandomWalk(100, seededRng(111)));
      priceSeries.set('B', generateRandomWalk(100, seededRng(222)));

      const result = strictSelector.selectTopPairs(priceSeries);
      expect(result.length).toBe(0);
    });
  });

  describe('estimateHalfLife (via analyzePair)', () => {
    it('returns reasonable value for mean-reverting spread', () => {
      // Construct two series such that their normalized spread is mean-reverting:
      // A = 100 + cumulative walk, B = A + mean-reverting noise
      const rng = seededRng(9090);
      const n = 300;
      const base = generateRandomWalk(n, rng, 100);
      let noise = 0;
      const seriesA: number[] = [];
      const seriesB: number[] = [];
      for (let i = 0; i < n; i++) {
        noise = 0.7 * noise + (rng() - 0.5) * 1.0;
        seriesA.push(base[i]);
        seriesB.push(base[i] + noise);
      }

      const result = selector.analyzePair('A', 'B', seriesA, seriesB);
      // Half-life should be finite and positive for a mean-reverting spread
      expect(result.halfLife).toBeGreaterThan(0);
      expect(result.halfLife).toBeLessThan(Infinity);
    });

    it('returns Infinity for trending spread', () => {
      // Two diverging series create a trending spread
      const n = 200;
      const seriesA: number[] = [];
      const seriesB: number[] = [];
      for (let i = 0; i < n; i++) {
        seriesA.push(100 + i * 0.5);  // trending up
        seriesB.push(100 - i * 0.5);  // trending down
      }

      const result = selector.analyzePair('A', 'B', seriesA, seriesB);
      // Diverging series should have infinite half-life
      expect(result.halfLife).toBe(Infinity);
    });
  });
});

describe('CorrelationMatrixCalculator - new methods', () => {
  let calc: CorrelationMatrixCalculator;

  beforeEach(() => {
    calc = new CorrelationMatrixCalculator();
  });

  describe('getHighlyCorrelated()', () => {
    it('returns empty for uncorrelated data', () => {
      const rng1 = seededRng(42);
      const rng2 = seededRng(9999);
      const n = 500;
      const a: number[] = [];
      const b: number[] = [];
      for (let i = 0; i < n; i++) {
        a.push(rng1() - 0.5);
        b.push(rng2() - 0.5);
      }
      const returns = new Map<string, number[]>();
      returns.set('A', a);
      returns.set('B', b);
      const result = calc.calculate(returns);

      const highCorr = calc.getHighlyCorrelated(result, 0.8);
      expect(highCorr.length).toBe(0);
    });

    it('finds highly correlated pairs', () => {
      // Create two perfectly correlated series
      const series = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
      const returns = new Map<string, number[]>();
      returns.set('BTC', [...series]);
      returns.set('BTC_CLONE', [...series]);
      const result = calc.calculate(returns);

      const highCorr = calc.getHighlyCorrelated(result, 0.8);
      expect(highCorr.length).toBe(1);
      expect(highCorr[0].pairA).toBe('BTC');
      expect(highCorr[0].pairB).toBe('BTC_CLONE');
      expect(highCorr[0].correlation).toBeCloseTo(1.0, 5);
    });

    it('respects threshold', () => {
      // Create a series with moderate correlation (~0.7-0.9)
      const base = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01,
        0.03, -0.01, 0.02, -0.04, 0.01, -0.02, 0.03, 0.01, -0.03, 0.02];
      const noisy = base.map((v, i) => v + (i % 3 === 0 ? 0.015 : -0.01));
      const returns = new Map<string, number[]>();
      returns.set('A', base);
      returns.set('B', noisy);
      const result = calc.calculate(returns);

      const corr = result.matrix[0][1];

      // With a threshold above the actual correlation, should return empty
      const highThreshold = calc.getHighlyCorrelated(result, Math.abs(corr) + 0.05);
      expect(highThreshold.length).toBe(0);

      // With a threshold at or below the actual correlation, should return the pair
      const lowThreshold = calc.getHighlyCorrelated(result, Math.abs(corr) - 0.05);
      expect(lowThreshold.length).toBe(1);
    });

    it('sorted by absolute correlation descending', () => {
      // Create 3 assets: A perfectly correlated with B, A moderately correlated with C
      const base = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01,
        0.03, -0.01, 0.02, -0.04, 0.01, -0.02, 0.03, 0.01, -0.03, 0.02];
      const perfect = [...base]; // correlation = 1.0
      const moderate = base.map((v, i) => v * 0.8 + (i % 2 === 0 ? 0.005 : -0.005));

      const returns = new Map<string, number[]>();
      returns.set('A', base);
      returns.set('B', perfect);
      returns.set('C', moderate);
      const result = calc.calculate(returns);

      const highCorr = calc.getHighlyCorrelated(result, 0.5);
      // Should be sorted by absolute correlation descending
      if (highCorr.length >= 2) {
        expect(Math.abs(highCorr[0].correlation)).toBeGreaterThanOrEqual(
          Math.abs(highCorr[1].correlation),
        );
      }
    });
  });

  describe('getInverseCorrelated()', () => {
    it('returns empty when no inverse pairs', () => {
      // Two positively correlated series
      const series = [0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05];
      const returns = new Map<string, number[]>();
      returns.set('A', series);
      returns.set('B', series.map(v => v * 2));
      const result = calc.calculate(returns);

      const inversePairs = calc.getInverseCorrelated(result, -0.5);
      expect(inversePairs.length).toBe(0);
    });

    it('finds inverse correlated pairs', () => {
      const series = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
      const inverse = series.map(v => -v);
      const returns = new Map<string, number[]>();
      returns.set('A', series);
      returns.set('B', inverse);
      const result = calc.calculate(returns);

      const inversePairs = calc.getInverseCorrelated(result, -0.5);
      expect(inversePairs.length).toBe(1);
      expect(inversePairs[0].pairA).toBe('A');
      expect(inversePairs[0].pairB).toBe('B');
      expect(inversePairs[0].correlation).toBeCloseTo(-1.0, 5);
    });

    it('respects threshold', () => {
      const series = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
      const inverse = series.map(v => -v);
      const returns = new Map<string, number[]>();
      returns.set('A', series);
      returns.set('B', inverse);
      const result = calc.calculate(returns);

      // With threshold of -0.5, should find the pair (correlation is -1.0)
      const withRelaxed = calc.getInverseCorrelated(result, -0.5);
      expect(withRelaxed.length).toBe(1);

      // With threshold of -1.1, should not find any pair
      const withStrict = calc.getInverseCorrelated(result, -1.1);
      expect(withStrict.length).toBe(0);
    });
  });
});
