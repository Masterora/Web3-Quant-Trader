export interface BenchmarkComparison {
  strategyReturn: number;          // total return %
  benchmarkReturn: number;         // total return %
  alpha: number;                   // strategy excess return (annualized)
  beta: number;                    // sensitivity to benchmark
  informationRatio: number;        // risk-adjusted alpha
  correlationCoefficient: number;  // correlation with benchmark
  trackingError: number;           // std of excess returns (annualized)
}

export class BenchmarkCalculator {
  // Calculate benchmark comparison
  compare(strategyReturns: number[], benchmarkReturns: number[]): BenchmarkComparison {
    const n = Math.min(strategyReturns.length, benchmarkReturns.length);

    if (n < 2) {
      return {
        strategyReturn: 0, benchmarkReturn: 0, alpha: 0, beta: 0,
        informationRatio: 0, correlationCoefficient: 0, trackingError: 0,
      };
    }

    const sReturns = strategyReturns.slice(0, n);
    const bReturns = benchmarkReturns.slice(0, n);

    // Total cumulative returns
    const strategyTotal = sReturns.reduce((cum, r) => cum * (1 + r), 1) - 1;
    const benchmarkTotal = bReturns.reduce((cum, r) => cum * (1 + r), 1) - 1;

    // Means
    const sMean = sReturns.reduce((s, r) => s + r, 0) / n;
    const bMean = bReturns.reduce((s, r) => s + r, 0) / n;

    // Covariance and variances
    let covariance = 0;
    let sVariance = 0;
    let bVariance = 0;
    for (let i = 0; i < n; i++) {
      covariance += (sReturns[i] - sMean) * (bReturns[i] - bMean);
      sVariance += (sReturns[i] - sMean) ** 2;
      bVariance += (bReturns[i] - bMean) ** 2;
    }
    covariance /= n;
    sVariance /= n;
    bVariance /= n;

    // Beta = cov(strategy, benchmark) / var(benchmark)
    const beta = bVariance > 0 ? covariance / bVariance : 0;

    // Alpha = mean(strategy) - beta * mean(benchmark), annualized
    const alpha = (sMean - beta * bMean) * 252;

    // Correlation
    const sStd = Math.sqrt(sVariance);
    const bStd = Math.sqrt(bVariance);
    const correlation = (sStd > 0 && bStd > 0) ? covariance / (sStd * bStd) : 0;

    // Tracking error = std of excess returns (annualized)
    const excessReturns = sReturns.map((r, i) => r - bReturns[i]);
    const exMean = excessReturns.reduce((s, r) => s + r, 0) / n;
    const exVariance = excessReturns.reduce((s, r) => s + (r - exMean) ** 2, 0) / n;
    const trackingError = Math.sqrt(exVariance) * Math.sqrt(252);

    // Information ratio = annualized alpha / tracking error
    const informationRatio = trackingError > 0 ? alpha / trackingError : 0;

    return {
      strategyReturn: strategyTotal * 100,  // as percentage
      benchmarkReturn: benchmarkTotal * 100,
      alpha,
      beta,
      informationRatio,
      correlationCoefficient: correlation,
      trackingError,
    };
  }

  // Generate benchmark return series from price data
  priceToReturns(prices: number[]): number[] {
    const returns: number[] = [];
    for (let i = 1; i < prices.length; i++) {
      returns.push((prices[i] - prices[i - 1]) / prices[i - 1]);
    }
    return returns;
  }
}
