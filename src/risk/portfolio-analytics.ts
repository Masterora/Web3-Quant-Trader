export interface PortfolioAnalytics {
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  maxDrawdown: number;
  maxDrawdownDuration: number;  // in days
  annualizedReturn: number;
  volatility: number;
  winRate: number;
  profitFactor: number;
  totalTrades: number;
}

export interface DailyReturn {
  date: string;       // ISO date string
  returnPct: number;  // daily return percentage
  portfolioValue: number;
}

export class PortfolioAnalyticsCalculator {
  private riskFreeRate: number;  // annual rate, e.g. 0.04 for 4%

  constructor(riskFreeRate: number = 0.04) {
    this.riskFreeRate = riskFreeRate;
  }

  // Sharpe Ratio: (annualized return - risk free) / annualized volatility
  calculateSharpeRatio(dailyReturns: number[]): number {
    if (dailyReturns.length < 2) return 0;

    const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
    const variance = dailyReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (dailyReturns.length - 1);
    const stdDev = Math.sqrt(variance);

    if (stdDev === 0) return 0;

    const annualizedReturn = mean * 252;
    const annualizedStdDev = stdDev * Math.sqrt(252);

    return (annualizedReturn - this.riskFreeRate) / annualizedStdDev;
  }

  // Sortino Ratio: (annualized return - risk free) / downside deviation
  calculateSortinoRatio(dailyReturns: number[]): number {
    if (dailyReturns.length < 2) return 0;

    const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
    const negativeReturns = dailyReturns.filter(r => r < 0);

    if (negativeReturns.length === 0) return dailyReturns.length > 0 ? Infinity : 0;

    const downsideVariance = negativeReturns.reduce((s, r) => s + r ** 2, 0) / dailyReturns.length;
    const downsideDev = Math.sqrt(downsideVariance);

    if (downsideDev === 0) return 0;

    const annualizedReturn = mean * 252;
    const annualizedDownside = downsideDev * Math.sqrt(252);

    return (annualizedReturn - this.riskFreeRate) / annualizedDownside;
  }

  // Calmar Ratio: annualized return / max drawdown
  calculateCalmarRatio(dailyReturns: number[], maxDrawdown: number): number {
    if (maxDrawdown === 0) return 0;

    const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
    const annualizedReturn = mean * 252;

    return annualizedReturn / Math.abs(maxDrawdown);
  }

  // Max drawdown from equity curve (array of portfolio values)
  calculateMaxDrawdown(equityCurve: number[]): { maxDrawdown: number; maxDrawdownDuration: number } {
    if (equityCurve.length < 2) return { maxDrawdown: 0, maxDrawdownDuration: 0 };

    let peak = equityCurve[0];
    let maxDD = 0;
    let maxDDDuration = 0;
    let currentDDStart = 0;
    let inDrawdown = false;

    for (let i = 1; i < equityCurve.length; i++) {
      if (equityCurve[i] > peak) {
        peak = equityCurve[i];
        if (inDrawdown) {
          const duration = i - currentDDStart;
          if (duration > maxDDDuration) maxDDDuration = duration;
          inDrawdown = false;
        }
      } else {
        const dd = (peak - equityCurve[i]) / peak;
        if (!inDrawdown) {
          currentDDStart = i;
          inDrawdown = true;
        }
        if (dd > maxDD) maxDD = dd;
      }
    }

    // If still in drawdown
    if (inDrawdown) {
      const duration = equityCurve.length - currentDDStart;
      if (duration > maxDDDuration) maxDDDuration = duration;
    }

    return { maxDrawdown: maxDD, maxDrawdownDuration: maxDDDuration };
  }

  // Win rate and profit factor from trade PnLs
  calculateTradeStats(tradePnls: number[]): { winRate: number; profitFactor: number } {
    if (tradePnls.length === 0) return { winRate: 0, profitFactor: 0 };

    const wins = tradePnls.filter(p => p > 0);
    const losses = tradePnls.filter(p => p < 0);

    const winRate = wins.length / tradePnls.length;

    const totalProfit = wins.reduce((s, p) => s + p, 0);
    const totalLoss = Math.abs(losses.reduce((s, p) => s + p, 0));

    const profitFactor = totalLoss === 0 ? (totalProfit > 0 ? Infinity : 0) : totalProfit / totalLoss;

    return { winRate, profitFactor };
  }

  // Full analytics
  calculate(dailyReturns: number[], equityCurve: number[], tradePnls: number[]): PortfolioAnalytics {
    const { maxDrawdown, maxDrawdownDuration } = this.calculateMaxDrawdown(equityCurve);
    const { winRate, profitFactor } = this.calculateTradeStats(tradePnls);

    const mean = dailyReturns.length > 0 ?
      dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length : 0;
    const variance = dailyReturns.length > 1 ?
      dailyReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (dailyReturns.length - 1) : 0;

    return {
      sharpeRatio: this.calculateSharpeRatio(dailyReturns),
      sortinoRatio: this.calculateSortinoRatio(dailyReturns),
      calmarRatio: this.calculateCalmarRatio(dailyReturns, maxDrawdown),
      maxDrawdown,
      maxDrawdownDuration,
      annualizedReturn: mean * 252,
      volatility: Math.sqrt(variance) * Math.sqrt(252),
      winRate,
      profitFactor,
      totalTrades: tradePnls.length,
    };
  }
}
