export interface CorrelationResult {
  matrix: number[][];          // NxN correlation matrix
  assets: string[];            // asset names
  eigenvalues: number[];       // sorted descending
  eigenvectors: number[][];    // corresponding eigenvectors
}

export interface RegimeChangeResult {
  isRegimeChange: boolean;
  recentCorrelation: number;
  historicalCorrelation: number;
  changePercent: number;
  asset1: string;
  asset2: string;
}

export class CorrelationMatrixCalculator {
  // Calculate Pearson correlation matrix from return series
  // returns: Map<assetName, number[]> (each array is daily returns)
  calculate(returns: Map<string, number[]>): CorrelationResult {
    const assets = Array.from(returns.keys());
    const n = assets.length;

    if (n === 0) {
      return { matrix: [], assets: [], eigenvalues: [], eigenvectors: [] };
    }

    const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) {
          matrix[i][j] = 1;
        } else if (j > i) {
          const corr = this.pearsonCorrelation(returns.get(assets[i])!, returns.get(assets[j])!);
          matrix[i][j] = corr;
          matrix[j][i] = corr;
        }
      }
    }

    // Eigenvalue decomposition via power iteration
    const { eigenvalues, eigenvectors } = this.eigenDecomposition(matrix);

    return { matrix, assets, eigenvalues, eigenvectors };
  }

  // Pearson correlation between two arrays
  pearsonCorrelation(x: number[], y: number[]): number {
    const n = Math.min(x.length, y.length);
    if (n < 2) return 0;

    const xSlice = x.slice(0, n);
    const ySlice = y.slice(0, n);

    const xMean = xSlice.reduce((s, v) => s + v, 0) / n;
    const yMean = ySlice.reduce((s, v) => s + v, 0) / n;

    let cov = 0, xVar = 0, yVar = 0;
    for (let i = 0; i < n; i++) {
      const dx = xSlice[i] - xMean;
      const dy = ySlice[i] - yMean;
      cov += dx * dy;
      xVar += dx * dx;
      yVar += dy * dy;
    }

    const denom = Math.sqrt(xVar * yVar);
    return denom > 0 ? cov / denom : 0;
  }

  // Simple eigenvalue decomposition using power iteration
  // Returns top-k eigenvalues and eigenvectors
  private eigenDecomposition(matrix: number[][]): { eigenvalues: number[]; eigenvectors: number[][] } {
    const n = matrix.length;
    if (n === 0) return { eigenvalues: [], eigenvectors: [] };

    const eigenvalues: number[] = [];
    const eigenvectors: number[][] = [];

    // Deep copy matrix for deflation
    let A = matrix.map(row => [...row]);

    const k = Math.min(n, 3); // top 3 eigenvalues

    for (let ev = 0; ev < k; ev++) {
      // Power iteration
      let v: number[] = Array.from({ length: n }, (_, i) => (i === ev ? 1 : 0.5));
      // Normalize initial v
      let norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
      v = v.map(x => x / norm);
      let eigenvalue = 0;

      for (let iter = 0; iter < 100; iter++) {
        // Multiply A * v
        const Av = A.map(row => row.reduce((s, val, j) => s + val * v[j], 0));

        // Compute eigenvalue as Rayleigh quotient: v^T * A * v
        eigenvalue = v.reduce((s, vi, i) => s + vi * Av[i], 0);

        // Compute norm of Av
        norm = Math.sqrt(Av.reduce((s, x) => s + x * x, 0));
        if (norm === 0) break;

        // Normalize
        v = Av.map(x => x / norm);
      }

      eigenvalues.push(eigenvalue);
      eigenvectors.push(v);

      // Deflate: A = A - eigenvalue * v * v^T
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          A[i][j] -= eigenvalue * v[i] * v[j];
        }
      }
    }

    // Sort eigenvalues descending (with matching eigenvectors)
    const indexed = eigenvalues.map((val, idx) => ({ val, vec: eigenvectors[idx] }));
    indexed.sort((a, b) => b.val - a.val);

    return {
      eigenvalues: indexed.map(e => e.val),
      eigenvectors: indexed.map(e => e.vec),
    };
  }

  // Detect regime changes by comparing recent vs historical correlation
  detectRegimeChange(params: {
    recentReturns: Map<string, number[]>;    // last ~20 days
    historicalReturns: Map<string, number[]>; // last ~120 days
    threshold?: number;                       // default 0.3 (30% change)
  }): RegimeChangeResult[] {
    const threshold = params.threshold ?? 0.3;
    const results: RegimeChangeResult[] = [];

    const recentCorr = this.calculate(params.recentReturns);
    const histCorr = this.calculate(params.historicalReturns);

    for (let i = 0; i < recentCorr.assets.length; i++) {
      for (let j = i + 1; j < recentCorr.assets.length; j++) {
        const asset1 = recentCorr.assets[i];
        const asset2 = recentCorr.assets[j];

        // Find same pair in historical
        const hI = histCorr.assets.indexOf(asset1);
        const hJ = histCorr.assets.indexOf(asset2);

        if (hI < 0 || hJ < 0) continue;

        const recent = recentCorr.matrix[i][j];
        const historical = histCorr.matrix[hI][hJ];

        const change = Math.abs(recent - historical);

        results.push({
          isRegimeChange: change > threshold,
          recentCorrelation: recent,
          historicalCorrelation: historical,
          changePercent: historical !== 0 ? (change / Math.abs(historical)) * 100 : (change > 0 ? 100 : 0),
          asset1,
          asset2,
        });
      }
    }

    return results;
  }

  // Get pairs with |correlation| >= threshold, sorted by absolute correlation descending
  getHighlyCorrelated(
    result: CorrelationResult,
    threshold: number = 0.8,
  ): Array<{ pairA: string; pairB: string; correlation: number }> {
    const pairs: Array<{ pairA: string; pairB: string; correlation: number }> = [];

    for (let i = 0; i < result.assets.length; i++) {
      for (let j = i + 1; j < result.assets.length; j++) {
        const corr = result.matrix[i][j];
        if (Math.abs(corr) >= threshold) {
          pairs.push({
            pairA: result.assets[i],
            pairB: result.assets[j],
            correlation: corr,
          });
        }
      }
    }

    // Sort by absolute correlation descending
    pairs.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));
    return pairs;
  }

  // Get pairs with correlation <= threshold (inverse/negatively correlated)
  getInverseCorrelated(
    result: CorrelationResult,
    threshold: number = -0.5,
  ): Array<{ pairA: string; pairB: string; correlation: number }> {
    const pairs: Array<{ pairA: string; pairB: string; correlation: number }> = [];

    for (let i = 0; i < result.assets.length; i++) {
      for (let j = i + 1; j < result.assets.length; j++) {
        const corr = result.matrix[i][j];
        if (corr <= threshold) {
          pairs.push({
            pairA: result.assets[i],
            pairB: result.assets[j],
            correlation: corr,
          });
        }
      }
    }

    // Sort by correlation ascending (most negative first)
    pairs.sort((a, b) => a.correlation - b.correlation);
    return pairs;
  }

  // Export correlation matrix as heatmap data (for visualization)
  toHeatmapData(result: CorrelationResult): Array<{ x: string; y: string; value: number }> {
    const data: Array<{ x: string; y: string; value: number }> = [];
    for (let i = 0; i < result.assets.length; i++) {
      for (let j = 0; j < result.assets.length; j++) {
        data.push({
          x: result.assets[j],
          y: result.assets[i],
          value: result.matrix[i][j],
        });
      }
    }
    return data;
  }
}
