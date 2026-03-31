export interface MonteCarloConfig {
  numPaths?: number;           // default 1000
  pathLength?: number;         // default 252 (1 year trading days)
  confidenceLevels?: number[]; // default [0.05, 0.25, 0.5, 0.75, 0.95]
  initialCapital?: number;     // default 10000
  seed?: number;               // optional seed for reproducibility (simple LCG)
}

export interface MonteCarloResult {
  paths: number[][];   // [pathIndex][dayIndex] = portfolio value
  percentiles: Map<number, number[]>;  // percentile -> equity curve
  finalValueDistribution: {
    mean: number;
    median: number;
    stdDev: number;
    percentile5: number;
    percentile25: number;
    percentile75: number;
    percentile95: number;
  };
  maxDrawdownDistribution: {
    mean: number;
    median: number;
    worst: number;
    percentile95: number;
  };
  ruinProbability: Map<number, number>;  // threshold% -> probability
}

// Simple seeded PRNG (Linear Congruential Generator)
export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed;
  }

  // Returns a random number in [0, 1)
  next(): number {
    // LCG parameters (Numerical Recipes)
    this.state = (1664525 * this.state + 1013904223) & 0xFFFFFFFF;
    return (this.state >>> 0) / 0x100000000;
  }

  // Box-Muller transform for normal distribution
  nextGaussian(): number {
    const u1 = this.next();
    const u2 = this.next();
    return Math.sqrt(-2 * Math.log(u1 || 1e-10)) * Math.cos(2 * Math.PI * u2);
  }
}

export class MonteCarloSimulator {
  private config: Required<MonteCarloConfig>;

  constructor(config?: MonteCarloConfig) {
    this.config = {
      numPaths: config?.numPaths ?? 1000,
      pathLength: config?.pathLength ?? 252,
      confidenceLevels: config?.confidenceLevels ?? [0.05, 0.25, 0.5, 0.75, 0.95],
      initialCapital: config?.initialCapital ?? 10000,
      seed: config?.seed ?? Date.now(),
    };
  }

  // Bootstrap resampling simulation
  // Takes historical daily returns, resamples them randomly to create synthetic paths
  simulateBootstrap(historicalReturns: number[]): MonteCarloResult {
    if (historicalReturns.length === 0) {
      return this.emptyResult();
    }

    const rng = new SeededRNG(this.config.seed);
    const { numPaths, pathLength, initialCapital } = this.config;
    const paths: number[][] = [];

    for (let p = 0; p < numPaths; p++) {
      const path: number[] = [initialCapital];
      let value = initialCapital;

      for (let d = 0; d < pathLength; d++) {
        // Randomly pick a historical return
        const idx = Math.floor(rng.next() * historicalReturns.length);
        const ret = historicalReturns[idx];
        value *= (1 + ret);
        path.push(value);
      }

      paths.push(path);
    }

    return this.analyzeResults(paths);
  }

  // Geometric Brownian Motion simulation
  // Model: dS/S = mu*dt + sigma*dW
  simulateGBM(params: { mu: number; sigma: number }): MonteCarloResult {
    const rng = new SeededRNG(this.config.seed);
    const { numPaths, pathLength, initialCapital } = this.config;
    const dt = 1 / 252; // daily
    const paths: number[][] = [];

    for (let p = 0; p < numPaths; p++) {
      const path: number[] = [initialCapital];
      let value = initialCapital;

      for (let d = 0; d < pathLength; d++) {
        const z = rng.nextGaussian();
        const drift = (params.mu - 0.5 * params.sigma ** 2) * dt;
        const diffusion = params.sigma * Math.sqrt(dt) * z;
        value *= Math.exp(drift + diffusion);
        path.push(value);
      }

      paths.push(path);
    }

    return this.analyzeResults(paths);
  }

  // Fit GBM parameters from historical returns
  fitGBMParams(returns: number[]): { mu: number; sigma: number } {
    if (returns.length === 0) return { mu: 0, sigma: 0 };

    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const variance = returns.length > 1
      ? returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1)
      : 0;

    // Annualize
    const mu = mean * 252;
    const sigma = Math.sqrt(variance * 252);

    return { mu, sigma };
  }

  private analyzeResults(paths: number[][]): MonteCarloResult {
    const numPaths = paths.length;
    const pathLength = paths[0]?.length ?? 0;

    // Final values
    const finalValues = paths.map(p => p[p.length - 1]);
    finalValues.sort((a, b) => a - b);

    const mean = finalValues.reduce((s, v) => s + v, 0) / numPaths;
    const variance = finalValues.reduce((s, v) => s + (v - mean) ** 2, 0) / (numPaths - 1);

    // Percentile equity curves
    const percentiles = new Map<number, number[]>();
    for (const level of this.config.confidenceLevels) {
      const curve: number[] = [];
      for (let d = 0; d < pathLength; d++) {
        const dayValues = paths.map(p => p[d]).sort((a, b) => a - b);
        const idx = Math.floor(level * numPaths);
        curve.push(dayValues[Math.min(idx, numPaths - 1)]);
      }
      percentiles.set(level, curve);
    }

    // Max drawdown for each path
    const maxDrawdowns = paths.map(path => {
      let peak = path[0];
      let maxDD = 0;
      for (const val of path) {
        if (val > peak) peak = val;
        const dd = (peak - val) / peak;
        if (dd > maxDD) maxDD = dd;
      }
      return maxDD;
    });
    maxDrawdowns.sort((a, b) => a - b);

    const ddMean = maxDrawdowns.reduce((s, v) => s + v, 0) / numPaths;

    // Ruin probability at various thresholds
    const ruinThresholds = [0.1, 0.2, 0.3, 0.5, 0.75];
    const ruinProbability = new Map<number, number>();
    for (const threshold of ruinThresholds) {
      const ruinCount = paths.filter(path => {
        const minValue = Math.min(...path);
        return minValue < this.config.initialCapital * (1 - threshold);
      }).length;
      ruinProbability.set(threshold, ruinCount / numPaths);
    }

    return {
      paths,
      percentiles,
      finalValueDistribution: {
        mean,
        median: finalValues[Math.floor(numPaths / 2)],
        stdDev: Math.sqrt(variance),
        percentile5: finalValues[Math.floor(0.05 * numPaths)],
        percentile25: finalValues[Math.floor(0.25 * numPaths)],
        percentile75: finalValues[Math.floor(0.75 * numPaths)],
        percentile95: finalValues[Math.floor(0.95 * numPaths)],
      },
      maxDrawdownDistribution: {
        mean: ddMean,
        median: maxDrawdowns[Math.floor(numPaths / 2)],
        worst: maxDrawdowns[numPaths - 1],
        percentile95: maxDrawdowns[Math.floor(0.95 * numPaths)],
      },
      ruinProbability,
    };
  }

  private emptyResult(): MonteCarloResult {
    return {
      paths: [],
      percentiles: new Map(),
      finalValueDistribution: {
        mean: 0, median: 0, stdDev: 0,
        percentile5: 0, percentile25: 0, percentile75: 0, percentile95: 0,
      },
      maxDrawdownDistribution: { mean: 0, median: 0, worst: 0, percentile95: 0 },
      ruinProbability: new Map(),
    };
  }
}
