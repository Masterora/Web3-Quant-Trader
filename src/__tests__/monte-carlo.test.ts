import { describe, it, expect } from 'vitest';
import { SeededRNG, MonteCarloSimulator, MonteCarloConfig } from '../backtest/monte-carlo';

// ─── SeededRNG ───────────────────────────────────────────────────────────────

describe('SeededRNG', () => {
  it('same seed produces same sequence', () => {
    const rng1 = new SeededRNG(42);
    const rng2 = new SeededRNG(42);
    const seq1 = Array.from({ length: 20 }, () => rng1.next());
    const seq2 = Array.from({ length: 20 }, () => rng2.next());
    expect(seq1).toEqual(seq2);
  });

  it('different seeds produce different sequences', () => {
    const rng1 = new SeededRNG(42);
    const rng2 = new SeededRNG(999);
    const seq1 = Array.from({ length: 10 }, () => rng1.next());
    const seq2 = Array.from({ length: 10 }, () => rng2.next());
    expect(seq1).not.toEqual(seq2);
  });

  it('next() returns values in [0, 1)', () => {
    const rng = new SeededRNG(123);
    for (let i = 0; i < 1000; i++) {
      const val = rng.next();
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
  });

  it('nextGaussian() produces approximately Normal(0,1) mean', () => {
    const rng = new SeededRNG(77);
    const n = 10000;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += rng.nextGaussian();
    }
    const mean = sum / n;
    // Mean should be close to 0 (within ~0.05 for 10k samples)
    expect(Math.abs(mean)).toBeLessThan(0.1);
  });

  it('nextGaussian() produces approximately Normal(0,1) stddev', () => {
    const rng = new SeededRNG(88);
    const n = 10000;
    const values: number[] = [];
    for (let i = 0; i < n; i++) {
      values.push(rng.nextGaussian());
    }
    const mean = values.reduce((s, v) => s + v, 0) / n;
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
    const stdDev = Math.sqrt(variance);
    // StdDev should be close to 1
    expect(stdDev).toBeGreaterThan(0.9);
    expect(stdDev).toBeLessThan(1.1);
  });

  it('nextGaussian() with same seed is deterministic', () => {
    const rng1 = new SeededRNG(55);
    const rng2 = new SeededRNG(55);
    const seq1 = Array.from({ length: 50 }, () => rng1.nextGaussian());
    const seq2 = Array.from({ length: 50 }, () => rng2.nextGaussian());
    expect(seq1).toEqual(seq2);
  });
});

// ─── MonteCarloSimulator ─────────────────────────────────────────────────────

describe('MonteCarloSimulator', () => {
  // ─── simulateBootstrap ─────────────────────────────────────────────────

  describe('simulateBootstrap', () => {
    it('empty returns produces empty result', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      const result = sim.simulateBootstrap([]);
      expect(result.paths).toEqual([]);
      expect(result.finalValueDistribution.mean).toBe(0);
      expect(result.maxDrawdownDistribution.mean).toBe(0);
    });

    it('generates correct number of paths', () => {
      const sim = new MonteCarloSimulator({ numPaths: 50, pathLength: 10, seed: 1 });
      const returns = [0.01, -0.01, 0.02, -0.005, 0.015];
      const result = sim.simulateBootstrap(returns);
      expect(result.paths.length).toBe(50);
    });

    it('each path has correct length (pathLength + 1 for initial value)', () => {
      const sim = new MonteCarloSimulator({ numPaths: 10, pathLength: 20, seed: 1 });
      const returns = [0.01, -0.01, 0.02];
      const result = sim.simulateBootstrap(returns);
      for (const path of result.paths) {
        expect(path.length).toBe(21); // 20 days + initial
      }
    });

    it('with positive returns, mean final value > initial', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 100, initialCapital: 10000, seed: 42,
      });
      // All positive returns
      const returns = [0.01, 0.02, 0.005, 0.015, 0.008];
      const result = sim.simulateBootstrap(returns);
      expect(result.finalValueDistribution.mean).toBeGreaterThan(10000);
    });

    it('with negative returns, mean final value < initial', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 100, initialCapital: 10000, seed: 42,
      });
      // All negative returns
      const returns = [-0.01, -0.02, -0.005, -0.015, -0.008];
      const result = sim.simulateBootstrap(returns);
      expect(result.finalValueDistribution.mean).toBeLessThan(10000);
    });

    it('consistent results with same seed', () => {
      const config: MonteCarloConfig = { numPaths: 100, pathLength: 50, seed: 777 };
      const returns = [0.01, -0.01, 0.02, -0.005, 0.015];

      const sim1 = new MonteCarloSimulator(config);
      const result1 = sim1.simulateBootstrap(returns);

      const sim2 = new MonteCarloSimulator(config);
      const result2 = sim2.simulateBootstrap(returns);

      expect(result1.finalValueDistribution.mean).toBe(result2.finalValueDistribution.mean);
      expect(result1.paths[0]).toEqual(result2.paths[0]);
    });

    it('percentile curves exist for all confidence levels', () => {
      const levels = [0.05, 0.25, 0.5, 0.75, 0.95];
      const sim = new MonteCarloSimulator({
        numPaths: 100, pathLength: 20, confidenceLevels: levels, seed: 1,
      });
      const result = sim.simulateBootstrap([0.01, -0.01, 0.005]);
      for (const level of levels) {
        expect(result.percentiles.has(level)).toBe(true);
        expect(result.percentiles.get(level)!.length).toBe(21); // pathLength + 1
      }
    });

    it('percentile5 < median < percentile95 for mixed returns', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 1000, pathLength: 100, seed: 42,
      });
      const returns = [0.03, -0.02, 0.01, -0.01, 0.02, -0.03, 0.005, -0.005];
      const result = sim.simulateBootstrap(returns);
      const dist = result.finalValueDistribution;
      expect(dist.percentile5).toBeLessThan(dist.median);
      expect(dist.median).toBeLessThan(dist.percentile95);
    });

    it('all paths start at initial capital', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 50, pathLength: 10, initialCapital: 5000, seed: 1,
      });
      const result = sim.simulateBootstrap([0.01, -0.01]);
      for (const path of result.paths) {
        expect(path[0]).toBe(5000);
      }
    });

    it('single return value produces valid result', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 100, pathLength: 50, seed: 1,
      });
      const result = sim.simulateBootstrap([0.01]);
      expect(result.paths.length).toBe(100);
      // With a single positive return, all paths should go up
      expect(result.finalValueDistribution.mean).toBeGreaterThan(10000);
    });
  });

  // ─── simulateGBM ──────────────────────────────────────────────────────

  describe('simulateGBM', () => {
    it('generates paths with correct dimensions', () => {
      const sim = new MonteCarloSimulator({ numPaths: 30, pathLength: 50, seed: 1 });
      const result = sim.simulateGBM({ mu: 0.1, sigma: 0.2 });
      expect(result.paths.length).toBe(30);
      for (const path of result.paths) {
        expect(path.length).toBe(51); // 50 + initial
      }
    });

    it('positive drift results in mean final > initial', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 252, initialCapital: 10000, seed: 42,
      });
      const result = sim.simulateGBM({ mu: 0.15, sigma: 0.2 });
      expect(result.finalValueDistribution.mean).toBeGreaterThan(10000);
    });

    it('negative drift results in mean final < initial', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 252, initialCapital: 10000, seed: 42,
      });
      const result = sim.simulateGBM({ mu: -0.3, sigma: 0.2 });
      expect(result.finalValueDistribution.mean).toBeLessThan(10000);
    });

    it('higher sigma produces higher stdDev of final values', () => {
      const configBase: MonteCarloConfig = { numPaths: 500, pathLength: 252, seed: 42 };

      const simLow = new MonteCarloSimulator({ ...configBase });
      const resultLow = simLow.simulateGBM({ mu: 0.1, sigma: 0.1 });

      const simHigh = new MonteCarloSimulator({ ...configBase });
      const resultHigh = simHigh.simulateGBM({ mu: 0.1, sigma: 0.5 });

      expect(resultHigh.finalValueDistribution.stdDev).toBeGreaterThan(
        resultLow.finalValueDistribution.stdDev,
      );
    });

    it('all paths start at initial capital', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 20, pathLength: 10, initialCapital: 7500, seed: 1,
      });
      const result = sim.simulateGBM({ mu: 0.1, sigma: 0.2 });
      for (const path of result.paths) {
        expect(path[0]).toBe(7500);
      }
    });

    it('zero sigma produces near-deterministic paths', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 50, pathLength: 100, initialCapital: 10000, seed: 1,
      });
      const result = sim.simulateGBM({ mu: 0.1, sigma: 0 });
      // With zero volatility, all paths should be identical (pure drift)
      const finalValues = result.paths.map(p => p[p.length - 1]);
      const spread = Math.max(...finalValues) - Math.min(...finalValues);
      expect(spread).toBeCloseTo(0, 2);
    });
  });

  // ─── fitGBMParams ─────────────────────────────────────────────────────

  describe('fitGBMParams', () => {
    it('empty returns produces zeros', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      const params = sim.fitGBMParams([]);
      expect(params.mu).toBe(0);
      expect(params.sigma).toBe(0);
    });

    it('positive returns produce positive mu', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      const returns = [0.01, 0.02, 0.005, 0.015, 0.01];
      const params = sim.fitGBMParams(returns);
      expect(params.mu).toBeGreaterThan(0);
    });

    it('negative returns produce negative mu', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      const returns = [-0.01, -0.02, -0.005, -0.015, -0.01];
      const params = sim.fitGBMParams(returns);
      expect(params.mu).toBeLessThan(0);
    });

    it('volatile returns produce higher sigma', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      const calmReturns = [0.001, 0.002, -0.001, 0.0, 0.001];
      const wildReturns = [0.05, -0.04, 0.06, -0.03, 0.04];

      const calmParams = sim.fitGBMParams(calmReturns);
      const wildParams = sim.fitGBMParams(wildReturns);

      expect(wildParams.sigma).toBeGreaterThan(calmParams.sigma);
    });

    it('single return produces zero sigma', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      const params = sim.fitGBMParams([0.02]);
      expect(params.mu).toBeCloseTo(0.02 * 252, 5);
      expect(params.sigma).toBe(0);
    });

    it('annualizes correctly (252 trading days)', () => {
      const sim = new MonteCarloSimulator({ seed: 1 });
      // Known daily return: mean = 0.001 -> mu ~ 0.252
      const returns = Array(100).fill(0.001);
      const params = sim.fitGBMParams(returns);
      expect(params.mu).toBeCloseTo(0.252, 3);
      // All same value => variance = 0 => sigma = 0
      expect(params.sigma).toBeCloseTo(0, 5);
    });
  });

  // ─── maxDrawdownDistribution ──────────────────────────────────────────

  describe('maxDrawdownDistribution', () => {
    it('worst >= percentile95 >= mean', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 100, seed: 42,
      });
      const returns = [0.02, -0.03, 0.01, -0.02, 0.015, -0.01];
      const result = sim.simulateBootstrap(returns);
      const dd = result.maxDrawdownDistribution;
      expect(dd.worst).toBeGreaterThanOrEqual(dd.percentile95);
      expect(dd.percentile95).toBeGreaterThanOrEqual(dd.mean);
    });

    it('worst >= median', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 200, pathLength: 50, seed: 42,
      });
      const returns = [0.01, -0.02, 0.005, -0.01];
      const result = sim.simulateBootstrap(returns);
      const dd = result.maxDrawdownDistribution;
      expect(dd.worst).toBeGreaterThanOrEqual(dd.median);
    });

    it('drawdowns are non-negative', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 100, pathLength: 50, seed: 42,
      });
      const returns = [0.01, -0.01, 0.02, -0.005];
      const result = sim.simulateBootstrap(returns);
      const dd = result.maxDrawdownDistribution;
      expect(dd.mean).toBeGreaterThanOrEqual(0);
      expect(dd.median).toBeGreaterThanOrEqual(0);
      expect(dd.worst).toBeGreaterThanOrEqual(0);
      expect(dd.percentile95).toBeGreaterThanOrEqual(0);
    });
  });

  // ─── ruinProbability ──────────────────────────────────────────────────

  describe('ruinProbability', () => {
    it('higher thresholds have lower or equal ruin probability', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 100, seed: 42,
      });
      const returns = [0.02, -0.03, 0.01, -0.025, 0.015, -0.02];
      const result = sim.simulateBootstrap(returns);

      // Thresholds: 0.1, 0.2, 0.3, 0.5, 0.75
      const p10 = result.ruinProbability.get(0.1) ?? 0;
      const p20 = result.ruinProbability.get(0.2) ?? 0;
      const p30 = result.ruinProbability.get(0.3) ?? 0;
      const p50 = result.ruinProbability.get(0.5) ?? 0;
      const p75 = result.ruinProbability.get(0.75) ?? 0;

      // Each higher threshold should have lower or equal ruin probability
      expect(p10).toBeGreaterThanOrEqual(p20);
      expect(p20).toBeGreaterThanOrEqual(p30);
      expect(p30).toBeGreaterThanOrEqual(p50);
      expect(p50).toBeGreaterThanOrEqual(p75);
    });

    it('zero-return paths have zero ruin probability', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 100, pathLength: 50, seed: 42,
      });
      // All zero returns: portfolio never goes below initial
      const result = sim.simulateBootstrap([0]);
      for (const [, prob] of result.ruinProbability) {
        expect(prob).toBe(0);
      }
    });

    it('strong positive returns have low ruin probability at low thresholds', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 500, pathLength: 50, seed: 42,
      });
      const returns = [0.05, 0.03, 0.04, 0.02, 0.06];
      const result = sim.simulateBootstrap(returns);
      // Very strong positive returns: should not drop 10%
      expect(result.ruinProbability.get(0.1)).toBe(0);
    });

    it('ruin probabilities are between 0 and 1', () => {
      const sim = new MonteCarloSimulator({
        numPaths: 200, pathLength: 50, seed: 42,
      });
      const returns = [0.02, -0.03, 0.01, -0.02, 0.005];
      const result = sim.simulateBootstrap(returns);
      for (const [, prob] of result.ruinProbability) {
        expect(prob).toBeGreaterThanOrEqual(0);
        expect(prob).toBeLessThanOrEqual(1);
      }
    });
  });

  // ─── default config ───────────────────────────────────────────────────

  describe('default config', () => {
    it('uses default values when no config provided', () => {
      const sim = new MonteCarloSimulator();
      // We can verify by running a small simulation and checking structure
      // The defaults are numPaths=1000, pathLength=252, initialCapital=10000
      const returns = [0.01, -0.01];
      const result = sim.simulateBootstrap(returns);
      expect(result.paths.length).toBe(1000);
      expect(result.paths[0].length).toBe(253); // 252 + 1
      expect(result.paths[0][0]).toBe(10000);
    });
  });
});
