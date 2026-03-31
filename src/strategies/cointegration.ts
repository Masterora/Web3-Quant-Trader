export interface CointegrationResult {
  pair: [string, string];
  isCointegrated: boolean;
  testStatistic: number;       // ADF test statistic
  criticalValue: number;       // 5% significance level
  halfLife: number;            // mean reversion half-life in periods
  hedgeRatio: number;          // OLS regression slope (beta)
  intercept: number;           // OLS regression intercept (alpha)
  currentZScore: number;       // current z-score of the spread
  spreadMean: number;
  spreadStd: number;
}

export interface PairRanking {
  pair: [string, string];
  score: number;              // composite score (higher is more cointegrated)
  halfLife: number;
  hedgeRatio: number;
}

export class CointegrationEngine {
  // OLS regression: y = alpha + beta * x
  // Returns { slope (beta), intercept (alpha), residuals }
  olsRegression(y: number[], x: number[]): { slope: number; intercept: number; residuals: number[] } {
    const n = Math.min(y.length, x.length);
    if (n < 2) return { slope: 0, intercept: 0, residuals: [] };

    const xSlice = x.slice(0, n);
    const ySlice = y.slice(0, n);

    const xMean = xSlice.reduce((s, v) => s + v, 0) / n;
    const yMean = ySlice.reduce((s, v) => s + v, 0) / n;

    let ssXY = 0, ssXX = 0;
    for (let i = 0; i < n; i++) {
      ssXY += (xSlice[i] - xMean) * (ySlice[i] - yMean);
      ssXX += (xSlice[i] - xMean) ** 2;
    }

    const slope = ssXX > 0 ? ssXY / ssXX : 0;
    const intercept = yMean - slope * xMean;

    const residuals = ySlice.map((yi, i) => yi - (intercept + slope * xSlice[i]));

    return { slope, intercept, residuals };
  }

  // Augmented Dickey-Fuller test (simplified)
  // Tests H0: unit root (non-stationary) vs H1: stationary
  // Returns test statistic (more negative = more evidence of stationarity)
  adfTest(series: number[]): { testStatistic: number; criticalValue5: number; isStationary: boolean } {
    if (series.length < 10) {
      return { testStatistic: 0, criticalValue5: -2.86, isStationary: false };
    }

    // Compute first differences: dy_t = y_t - y_{t-1}
    const diff: number[] = [];
    const lagged: number[] = [];
    for (let i = 1; i < series.length; i++) {
      diff.push(series[i] - series[i - 1]);
      lagged.push(series[i - 1]);
    }

    // Regress dy_t = gamma * y_{t-1} + epsilon_t
    const regression = this.olsRegression(diff, lagged);
    const gamma = regression.slope;

    // Standard error of gamma
    const residuals = regression.residuals;
    const n = residuals.length;
    const sse = residuals.reduce((s, r) => s + r * r, 0);
    const mse = sse / (n - 2);

    const laggedMean = lagged.reduce((s, v) => s + v, 0) / lagged.length;
    const ssLagged = lagged.reduce((s, v) => s + (v - laggedMean) ** 2, 0);

    const seGamma = ssLagged > 0 ? Math.sqrt(mse / ssLagged) : 1;

    const testStatistic = seGamma > 0 ? gamma / seGamma : 0;

    // Approximate critical value at 5% significance (MacKinnon values for ~100 obs)
    const criticalValue5 = -2.86;

    return {
      testStatistic,
      criticalValue5,
      isStationary: testStatistic < criticalValue5,
    };
  }

  // Engle-Granger two-step cointegration test
  // Step 1: OLS regression of y on x
  // Step 2: ADF test on residuals
  testCointegration(priceY: number[], priceX: number[]): CointegrationResult {
    const pairName: [string, string] = ['Y', 'X'];  // will be overridden by testPair

    // Step 1: OLS
    const { slope, intercept, residuals } = this.olsRegression(priceY, priceX);

    // Step 2: ADF on residuals
    const adf = this.adfTest(residuals);

    // Half-life of mean reversion (from AR(1) fit on residuals)
    const halfLife = this.calculateHalfLife(residuals);

    // Spread statistics
    const spreadMean = residuals.length > 0
      ? residuals.reduce((s, r) => s + r, 0) / residuals.length
      : 0;
    const spreadVariance = residuals.length > 1
      ? residuals.reduce((s, r) => s + (r - spreadMean) ** 2, 0) / (residuals.length - 1)
      : 0;
    const spreadStd = Math.sqrt(spreadVariance);

    // Current z-score
    const currentSpread = residuals.length > 0 ? residuals[residuals.length - 1] : 0;
    const currentZScore = spreadStd > 0 ? (currentSpread - spreadMean) / spreadStd : 0;

    return {
      pair: pairName,
      isCointegrated: adf.isStationary,
      testStatistic: adf.testStatistic,
      criticalValue: adf.criticalValue5,
      halfLife,
      hedgeRatio: slope,
      intercept,
      currentZScore,
      spreadMean,
      spreadStd,
    };
  }

  // Test a specific named pair
  testPair(name1: string, prices1: number[], name2: string, prices2: number[]): CointegrationResult {
    const result = this.testCointegration(prices1, prices2);
    result.pair = [name1, name2];
    return result;
  }

  // Calculate half-life from AR(1) model on residuals
  // dr_t = phi * r_{t-1} -> half-life = -ln(2) / ln(1 + phi)
  calculateHalfLife(residuals: number[]): number {
    if (residuals.length < 3) return Infinity;

    const diff: number[] = [];
    const lagged: number[] = [];
    for (let i = 1; i < residuals.length; i++) {
      diff.push(residuals[i] - residuals[i - 1]);
      lagged.push(residuals[i - 1]);
    }

    const { slope: phi } = this.olsRegression(diff, lagged);

    // phi should be negative for mean reversion
    if (phi >= 0) return Infinity;

    const lambda = Math.log(1 + phi);
    if (lambda >= 0) return Infinity;

    return -Math.log(2) / lambda;
  }

  // Rank all pairs by cointegration strength
  rankPairs(prices: Map<string, number[]>): PairRanking[] {
    const assets = Array.from(prices.keys());
    const rankings: PairRanking[] = [];

    for (let i = 0; i < assets.length; i++) {
      for (let j = i + 1; j < assets.length; j++) {
        const result = this.testPair(
          assets[i], prices.get(assets[i])!,
          assets[j], prices.get(assets[j])!
        );

        // Score: more negative test statistic = better (more cointegrated)
        // Also consider half-life (lower is better, but too low means noise)
        const statScore = -result.testStatistic; // Higher is better
        const halfLifeScore = result.halfLife > 0 && result.halfLife < Infinity
          ? 1 / result.halfLife
          : 0;

        rankings.push({
          pair: [assets[i], assets[j]],
          score: statScore + halfLifeScore * 10,
          halfLife: result.halfLife,
          hedgeRatio: result.hedgeRatio,
        });
      }
    }

    // Sort by score descending (higher = more cointegrated)
    rankings.sort((a, b) => b.score - a.score);

    return rankings;
  }

  // Calculate current spread z-score for an existing pair
  getSpreadZScore(priceY: number[], priceX: number[], hedgeRatio: number, intercept: number): number {
    if (priceY.length === 0 || priceX.length === 0) return 0;

    const n = Math.min(priceY.length, priceX.length);
    const spreads: number[] = [];
    for (let i = 0; i < n; i++) {
      spreads.push(priceY[i] - hedgeRatio * priceX[i] - intercept);
    }

    const mean = spreads.reduce((s, v) => s + v, 0) / n;
    const variance = n > 1 ? spreads.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
    const std = Math.sqrt(variance);

    return std > 0 ? (spreads[spreads.length - 1] - mean) / std : 0;
  }
}
