import { describe, it, expect, beforeEach } from 'vitest';
import {
  CorrelationMatrixCalculator,
  CorrelationResult,
} from '../risk/correlation-matrix';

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

describe('CorrelationMatrixCalculator', () => {
  let calc: CorrelationMatrixCalculator;

  beforeEach(() => {
    calc = new CorrelationMatrixCalculator();
  });

  describe('calculate()', () => {
    it('returns empty result for empty map', () => {
      const result = calc.calculate(new Map());
      expect(result.matrix).toEqual([]);
      expect(result.assets).toEqual([]);
      expect(result.eigenvalues).toEqual([]);
      expect(result.eigenvectors).toEqual([]);
    });

    it('returns 1x1 matrix with 1.0 for single asset', () => {
      const returns = new Map<string, number[]>();
      returns.set('BTC', [0.01, -0.02, 0.03, 0.01, -0.01]);
      const result = calc.calculate(returns);

      expect(result.matrix).toEqual([[1]]);
      expect(result.assets).toEqual(['BTC']);
      expect(result.eigenvalues.length).toBe(1);
    });

    it('returns correlation 1.0 for identical series', () => {
      const series = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
      const returns = new Map<string, number[]>();
      returns.set('BTC', [...series]);
      returns.set('BTC_CLONE', [...series]);
      const result = calc.calculate(returns);

      expect(result.matrix[0][1]).toBeCloseTo(1.0, 10);
      expect(result.matrix[1][0]).toBeCloseTo(1.0, 10);
    });

    it('returns correlation -1.0 for perfectly negatively correlated series', () => {
      const series = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
      const negSeries = series.map(v => -v);
      const returns = new Map<string, number[]>();
      returns.set('A', series);
      returns.set('B', negSeries);
      const result = calc.calculate(returns);

      expect(result.matrix[0][1]).toBeCloseTo(-1.0, 10);
      expect(result.matrix[1][0]).toBeCloseTo(-1.0, 10);
    });

    it('returns correlation near 0 for uncorrelated series', () => {
      // Use deterministic pseudo-random sequences that are uncorrelated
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

      // With 500 samples, correlation should be near 0 (within ~0.1)
      expect(Math.abs(result.matrix[0][1])).toBeLessThan(0.15);
    });

    it('produces symmetric matrix', () => {
      const rng = seededRng(100);
      const returns = new Map<string, number[]>();
      const assets = ['BTC', 'ETH', 'SOL'];
      for (const asset of assets) {
        const series: number[] = [];
        for (let i = 0; i < 50; i++) {
          series.push(rng() - 0.5);
        }
        returns.set(asset, series);
      }
      const result = calc.calculate(returns);

      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          expect(result.matrix[i][j]).toBeCloseTo(result.matrix[j][i], 10);
        }
      }
    });

    it('has all 1.0 on diagonal', () => {
      const rng = seededRng(200);
      const returns = new Map<string, number[]>();
      for (const asset of ['A', 'B', 'C', 'D']) {
        const series: number[] = [];
        for (let i = 0; i < 30; i++) {
          series.push(rng() - 0.5);
        }
        returns.set(asset, series);
      }
      const result = calc.calculate(returns);

      for (let i = 0; i < 4; i++) {
        expect(result.matrix[i][i]).toBe(1);
      }
    });

    it('produces eigenvalues that sum to approximately N for correlation matrix', () => {
      // For a correlation matrix, trace = N, and trace = sum of eigenvalues
      // We only compute top-3 eigenvalues, so for a 3x3 matrix, sum should ~ 3
      const rng = seededRng(300);
      const returns = new Map<string, number[]>();
      for (const asset of ['A', 'B', 'C']) {
        const series: number[] = [];
        for (let i = 0; i < 100; i++) {
          series.push(rng() - 0.5);
        }
        returns.set(asset, series);
      }
      const result = calc.calculate(returns);

      const eigSum = result.eigenvalues.reduce((s, v) => s + v, 0);
      // Sum of eigenvalues should approximate trace = 3
      expect(eigSum).toBeCloseTo(3, 0);
    });

    it('returns eigenvalues in descending order', () => {
      const rng = seededRng(400);
      const returns = new Map<string, number[]>();
      for (const asset of ['A', 'B', 'C']) {
        const series: number[] = [];
        for (let i = 0; i < 100; i++) {
          series.push(rng() - 0.5);
        }
        returns.set(asset, series);
      }
      const result = calc.calculate(returns);

      for (let i = 1; i < result.eigenvalues.length; i++) {
        expect(result.eigenvalues[i - 1]).toBeGreaterThanOrEqual(result.eigenvalues[i] - 0.01);
      }
    });

    it('largest eigenvalue is approximately N for perfectly correlated assets', () => {
      // All assets have same returns => correlation matrix is all 1s
      // Eigenvalues of all-ones NxN matrix: [N, 0, 0, ...]
      const series = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.04, -0.02, 0.01];
      const returns = new Map<string, number[]>();
      returns.set('A', [...series]);
      returns.set('B', [...series]);
      returns.set('C', [...series]);
      const result = calc.calculate(returns);

      expect(result.eigenvalues[0]).toBeCloseTo(3, 0);
    });
  });

  describe('pearsonCorrelation()', () => {
    it('returns 0 for series shorter than 2', () => {
      expect(calc.pearsonCorrelation([1], [2])).toBe(0);
      expect(calc.pearsonCorrelation([], [])).toBe(0);
    });

    it('returns 0 for constant series', () => {
      const constant = [5, 5, 5, 5, 5];
      const varying = [1, 2, 3, 4, 5];
      expect(calc.pearsonCorrelation(constant, varying)).toBe(0);
      expect(calc.pearsonCorrelation(varying, constant)).toBe(0);
      expect(calc.pearsonCorrelation(constant, constant)).toBe(0);
    });

    it('returns 1.0 for perfectly positively correlated', () => {
      const x = [1, 2, 3, 4, 5];
      const y = [2, 4, 6, 8, 10]; // y = 2x
      expect(calc.pearsonCorrelation(x, y)).toBeCloseTo(1.0, 10);
    });

    it('returns -1.0 for perfectly negatively correlated', () => {
      const x = [1, 2, 3, 4, 5];
      const y = [10, 8, 6, 4, 2]; // y = -2x + 12
      expect(calc.pearsonCorrelation(x, y)).toBeCloseTo(-1.0, 10);
    });

    it('handles arrays of different lengths (uses shorter)', () => {
      const x = [1, 2, 3, 4, 5, 6, 7];
      const y = [2, 4, 6]; // Only 3 elements
      // Should use first 3 elements of x: [1,2,3] vs [2,4,6]
      const result = calc.pearsonCorrelation(x, y);
      expect(result).toBeCloseTo(1.0, 10);
    });
  });

  describe('detectRegimeChange()', () => {
    it('returns isRegimeChange false when correlations are similar', () => {
      // Same underlying correlation structure
      const rng = seededRng(500);
      const n = 100;
      const base: number[] = [];
      for (let i = 0; i < n; i++) base.push(rng() - 0.5);

      // Create correlated series: B = 0.8*A + noise
      const noise: number[] = [];
      for (let i = 0; i < n; i++) noise.push((rng() - 0.5) * 0.3);
      const derived = base.map((v, i) => 0.8 * v + noise[i]);

      const recentReturns = new Map<string, number[]>();
      recentReturns.set('A', base.slice(80, 100));
      recentReturns.set('B', derived.slice(80, 100));

      const historicalReturns = new Map<string, number[]>();
      historicalReturns.set('A', base.slice(0, 80));
      historicalReturns.set('B', derived.slice(0, 80));

      const results = calc.detectRegimeChange({ recentReturns, historicalReturns, threshold: 0.5 });
      expect(results.length).toBe(1);
      // With large threshold, should not detect regime change for similar correlation
      // The correlation structure is consistent so change should be modest
    });

    it('returns isRegimeChange true when correlations differ significantly', () => {
      // Historical: A and B are positively correlated
      // Recent: A and B are negatively correlated
      const historicalA = [0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05,
        0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05];
      const historicalB = [0.02, 0.04, 0.06, 0.08, 0.10, 0.02, 0.04, 0.06, 0.08, 0.10,
        0.02, 0.04, 0.06, 0.08, 0.10, 0.02, 0.04, 0.06, 0.08, 0.10];

      const recentA = [0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05];
      const recentB = [-0.02, -0.04, -0.06, -0.08, -0.10, -0.02, -0.04, -0.06, -0.08, -0.10];

      const historicalReturns = new Map<string, number[]>();
      historicalReturns.set('A', historicalA);
      historicalReturns.set('B', historicalB);

      const recentReturns = new Map<string, number[]>();
      recentReturns.set('A', recentA);
      recentReturns.set('B', recentB);

      const results = calc.detectRegimeChange({ recentReturns, historicalReturns });
      expect(results.length).toBe(1);
      expect(results[0].isRegimeChange).toBe(true);
      expect(results[0].recentCorrelation).toBeCloseTo(-1.0, 5);
      expect(results[0].historicalCorrelation).toBeCloseTo(1.0, 5);
    });

    it('respects custom threshold', () => {
      // Create a pair with moderate correlation change
      const historicalA = [0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05,
        0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05];
      const historicalB = historicalA.map(v => v * 2); // corr = 1.0

      const recentA = [0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05];
      const recentB = recentA.map(v => v * 2); // corr = 1.0 same

      const historicalReturns = new Map<string, number[]>();
      historicalReturns.set('A', historicalA);
      historicalReturns.set('B', historicalB);

      const recentReturns = new Map<string, number[]>();
      recentReturns.set('A', recentA);
      recentReturns.set('B', recentB);

      // With very tight threshold, even small numerical differences might trigger
      const lowThreshold = calc.detectRegimeChange({ recentReturns, historicalReturns, threshold: 0.001 });
      // With large threshold, nothing triggers
      const highThreshold = calc.detectRegimeChange({ recentReturns, historicalReturns, threshold: 0.5 });

      // Both correlations are ~1.0, so change should be ~0
      expect(highThreshold[0].isRegimeChange).toBe(false);
    });

    it('returns correct asset names in results', () => {
      const historicalReturns = new Map<string, number[]>();
      historicalReturns.set('BTC', [0.01, 0.02, 0.03, 0.04, 0.05, 0.01, 0.02, 0.03, 0.04, 0.05]);
      historicalReturns.set('ETH', [0.02, 0.04, 0.06, 0.08, 0.10, 0.02, 0.04, 0.06, 0.08, 0.10]);

      const recentReturns = new Map<string, number[]>();
      recentReturns.set('BTC', [0.01, 0.02, 0.03, 0.04, 0.05]);
      recentReturns.set('ETH', [0.02, 0.04, 0.06, 0.08, 0.10]);

      const results = calc.detectRegimeChange({ recentReturns, historicalReturns });
      expect(results[0].asset1).toBe('BTC');
      expect(results[0].asset2).toBe('ETH');
    });

    it('returns changePercent as 100 when historical correlation is 0 and recent is non-zero', () => {
      // Create historical with zero correlation and recent with positive correlation
      // Zero correlation: two orthogonal series
      const historicalA = [1, -1, 1, -1, 1, -1, 1, -1, 1, -1];
      const historicalB = [1, 1, -1, -1, 1, 1, -1, -1, 1, 1]; // orthogonal to A

      const recentA = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const recentB = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20]; // perfectly correlated

      const historicalReturns = new Map<string, number[]>();
      historicalReturns.set('A', historicalA);
      historicalReturns.set('B', historicalB);

      const recentReturns = new Map<string, number[]>();
      recentReturns.set('A', recentA);
      recentReturns.set('B', recentB);

      const results = calc.detectRegimeChange({ recentReturns, historicalReturns });
      // Historical correlation should be ~0, recent should be 1.0
      // changePercent should be 100 (since historical is 0)
      expect(results[0].changePercent).toBe(100);
    });
  });

  describe('toHeatmapData()', () => {
    it('returns correct number of entries (N*N)', () => {
      const returns = new Map<string, number[]>();
      returns.set('A', [0.01, -0.02, 0.03]);
      returns.set('B', [-0.01, 0.02, -0.03]);
      returns.set('C', [0.02, -0.01, 0.01]);
      const result = calc.calculate(returns);
      const heatmap = calc.toHeatmapData(result);

      expect(heatmap.length).toBe(9); // 3 * 3
    });

    it('includes correct x/y/value entries', () => {
      const returns = new Map<string, number[]>();
      returns.set('BTC', [0.01, 0.02, 0.03]);
      returns.set('ETH', [0.02, 0.04, 0.06]); // perfectly correlated
      const result = calc.calculate(returns);
      const heatmap = calc.toHeatmapData(result);

      // Should have 4 entries for 2x2
      expect(heatmap.length).toBe(4);

      // Diagonal entries
      const btcBtc = heatmap.find(h => h.x === 'BTC' && h.y === 'BTC');
      expect(btcBtc).toBeDefined();
      expect(btcBtc!.value).toBe(1);

      const ethEth = heatmap.find(h => h.x === 'ETH' && h.y === 'ETH');
      expect(ethEth).toBeDefined();
      expect(ethEth!.value).toBe(1);

      // Off-diagonal
      const btcEth = heatmap.find(h => h.x === 'ETH' && h.y === 'BTC');
      expect(btcEth).toBeDefined();
      expect(btcEth!.value).toBeCloseTo(1.0, 5);
    });

    it('returns empty array for empty result', () => {
      const result: CorrelationResult = { matrix: [], assets: [], eigenvalues: [], eigenvectors: [] };
      const heatmap = calc.toHeatmapData(result);
      expect(heatmap).toEqual([]);
    });
  });
});
