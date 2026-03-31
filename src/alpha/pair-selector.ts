import { CointegrationEngine } from '../strategies/cointegration';
import { StatisticsUtils } from '../backtest/statistics';

export interface PairCandidate {
  pairA: string;
  pairB: string;
  score: number;        // composite score, higher is better
  correlation: number;  // Pearson correlation
  cointegrationPValue: number; // lower = stronger cointegration
  spreadMean: number;
  spreadStdDev: number;
  spreadVolatility: number; // stddev / mean of absolute spread
  halfLife: number;      // mean-reversion half-life in periods
  eligible: boolean;     // passes all quality filters
}

export interface PairSelectorConfig {
  minDataPoints?: number;   // default 60
  maxPValue?: number;       // default 0.05 — cointegration p-value threshold
  minCorrelation?: number;  // default 0.5 — minimum absolute correlation
  maxHalfLife?: number;     // default 100 — max half-life periods
  minHalfLife?: number;     // default 1 — min half-life periods
}

export class PairSelector {
  private config: Required<PairSelectorConfig>;
  private cointegrationEngine: CointegrationEngine;

  constructor(config?: PairSelectorConfig) {
    this.config = {
      minDataPoints: config?.minDataPoints ?? 60,
      maxPValue: config?.maxPValue ?? 0.05,
      minCorrelation: config?.minCorrelation ?? 0.5,
      maxHalfLife: config?.maxHalfLife ?? 100,
      minHalfLife: config?.minHalfLife ?? 1,
    };
    this.cointegrationEngine = new CointegrationEngine();
  }

  // Rank all possible pairs from a set of price series
  // priceSeries: Map<symbol, number[]> — each symbol has an array of prices
  rankPairs(priceSeries: Map<string, number[]>): PairCandidate[] {
    const symbols = Array.from(priceSeries.keys());
    const candidates: PairCandidate[] = [];

    // Generate all combinations (n choose 2)
    for (let i = 0; i < symbols.length; i++) {
      for (let j = i + 1; j < symbols.length; j++) {
        const pairA = symbols[i];
        const pairB = symbols[j];
        const seriesA = priceSeries.get(pairA)!;
        const seriesB = priceSeries.get(pairB)!;

        // Skip if not enough data
        const minLen = Math.min(seriesA.length, seriesB.length);
        if (minLen < this.config.minDataPoints) continue;

        // Trim to same length
        const a = seriesA.slice(-minLen);
        const b = seriesB.slice(-minLen);

        const candidate = this.analyzePair(pairA, pairB, a, b);
        candidates.push(candidate);
      }
    }

    // Sort by score descending
    candidates.sort((a, b) => b.score - a.score);
    return candidates;
  }

  // Analyze a single pair
  analyzePair(pairA: string, pairB: string, seriesA: number[], seriesB: number[]): PairCandidate {
    // 1. Correlation
    const correlation = StatisticsUtils.correlation(seriesA, seriesB);

    // 2. Cointegration (using existing engine)
    const cointResult = this.cointegrationEngine.testCointegration(seriesA, seriesB);

    // 3. Approximate p-value from ADF test statistic
    const cointegrationPValue = this.approximatePValue(cointResult.testStatistic);

    // 4. Spread statistics (normalized)
    // spread = seriesA[i] / seriesA[0] - seriesB[i] / seriesB[0]
    const normA = seriesA.map(v => v / seriesA[0]);
    const normB = seriesB.map(v => v / seriesB[0]);
    const spread = normA.map((v, i) => v - normB[i]);

    const spreadMean = StatisticsUtils.mean(spread);
    const spreadStdDev = StatisticsUtils.stddev(spread);
    const spreadVolatility = spreadStdDev / (Math.abs(spreadMean) || 1);

    // 5. Half-life estimation (Ornstein-Uhlenbeck)
    const halfLife = this.estimateHalfLife(spread);

    // 6. Eligibility check
    const eligible =
      Math.abs(correlation) >= this.config.minCorrelation &&
      cointegrationPValue <= this.config.maxPValue &&
      halfLife >= this.config.minHalfLife &&
      halfLife <= this.config.maxHalfLife;

    // 7. Composite score (higher = better)
    // Factors: low p-value, high correlation, moderate half-life, high spread volatility
    const pValueScore = Math.max(0, 1 - cointegrationPValue / 0.1); // 0-1, higher for lower p
    const correlationScore = Math.abs(correlation); // 0-1
    const halfLifeScore = halfLife > 0 && halfLife <= this.config.maxHalfLife
      ? 1 - halfLife / this.config.maxHalfLife
      : 0;
    const volatilityScore = Math.min(1, spreadVolatility / 2); // 0-1

    const score = eligible
      ? 0.35 * pValueScore + 0.25 * correlationScore + 0.2 * halfLifeScore + 0.2 * volatilityScore
      : 0;

    return {
      pairA,
      pairB,
      score,
      correlation,
      cointegrationPValue,
      spreadMean,
      spreadStdDev,
      spreadVolatility,
      halfLife,
      eligible,
    };
  }

  // Select top N eligible pairs
  selectTopPairs(priceSeries: Map<string, number[]>, count: number = 5): PairCandidate[] {
    const ranked = this.rankPairs(priceSeries);
    return ranked.filter(p => p.eligible).slice(0, count);
  }

  // Estimate mean-reversion half-life using OLS on spread lag
  private estimateHalfLife(spread: number[]): number {
    if (spread.length < 3) return Infinity;

    // y = spread[t] - spread[t-1], x = spread[t-1]
    // OLS: y = a + b*x -> half-life = -ln(2)/ln(1+b)
    const n = spread.length - 1;
    const y: number[] = [];
    const x: number[] = [];

    for (let i = 1; i <= n; i++) {
      y.push(spread[i] - spread[i - 1]);
      x.push(spread[i - 1]);
    }

    const xMean = StatisticsUtils.mean(x);
    const yMean = StatisticsUtils.mean(y);

    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (x[i] - xMean) * (y[i] - yMean);
      den += (x[i] - xMean) ** 2;
    }

    if (den === 0) return Infinity;
    const beta = num / den;

    // beta should be negative for mean-reversion
    if (beta >= 0) return Infinity;

    const halfLife = -Math.log(2) / Math.log(1 + beta);
    return halfLife > 0 ? halfLife : Infinity;
  }

  // Approximate p-value from ADF test statistic using MacKinnon critical values
  // Critical values (approximate for ~100+ observations):
  //   1% : -3.43
  //   5% : -2.86
  //   10%: -2.57
  private approximatePValue(testStatistic: number): number {
    // Interpolate between known critical value / p-value pairs
    const table: Array<[number, number]> = [
      [-4.0, 0.001],
      [-3.43, 0.01],
      [-2.86, 0.05],
      [-2.57, 0.10],
      [-1.94, 0.30],
      [-1.62, 0.50],
      [-0.5, 0.90],
      [0.0, 0.95],
      [1.0, 0.99],
    ];

    // If more negative than the most extreme entry, return smallest p
    if (testStatistic <= table[0][0]) return table[0][1];
    // If more positive than the last entry, return largest p
    if (testStatistic >= table[table.length - 1][0]) return table[table.length - 1][1];

    // Linear interpolation
    for (let i = 1; i < table.length; i++) {
      if (testStatistic <= table[i][0]) {
        const [stat0, p0] = table[i - 1];
        const [stat1, p1] = table[i];
        const frac = (testStatistic - stat0) / (stat1 - stat0);
        return p0 + frac * (p1 - p0);
      }
    }

    return 0.99; // fallback
  }
}
