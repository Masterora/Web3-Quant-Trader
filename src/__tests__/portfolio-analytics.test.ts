import { describe, it, expect, beforeEach } from 'vitest';
import { PortfolioAnalyticsCalculator } from '../risk/portfolio-analytics';

describe('PortfolioAnalyticsCalculator', () => {
  let calc: PortfolioAnalyticsCalculator;

  beforeEach(() => {
    calc = new PortfolioAnalyticsCalculator(0.04); // 4% risk-free rate
  });

  // ─── calculateSharpeRatio ───

  describe('calculateSharpeRatio', () => {
    it('returns 0 for empty returns', () => {
      expect(calc.calculateSharpeRatio([])).toBe(0);
    });

    it('returns 0 for single return (need at least 2)', () => {
      expect(calc.calculateSharpeRatio([0.01])).toBe(0);
    });

    it('returns 0 for identical returns (zero volatility)', () => {
      expect(calc.calculateSharpeRatio([0.01, 0.01, 0.01, 0.01])).toBe(0);
    });

    it('positive returns yield positive Sharpe', () => {
      // Large positive daily returns that exceed risk-free rate annualized
      const returns = [0.005, 0.006, 0.004, 0.005, 0.007, 0.003, 0.005, 0.006, 0.004, 0.005];
      const sharpe = calc.calculateSharpeRatio(returns);
      expect(sharpe).toBeGreaterThan(0);
    });

    it('negative returns yield negative Sharpe', () => {
      const returns = [-0.01, -0.02, -0.01, -0.015, -0.012];
      const sharpe = calc.calculateSharpeRatio(returns);
      expect(sharpe).toBeLessThan(0);
    });

    it('calculates correct Sharpe for known values', () => {
      // Returns with mean = 0 and some positive stdDev
      // mean = 0, annualizedReturn = 0
      // Sharpe = (0 - 0.04) / annualizedStdDev < 0
      const returns = [0.01, -0.01, 0.01, -0.01];
      const sharpe = calc.calculateSharpeRatio(returns);
      expect(sharpe).toBeLessThan(0);  // because annualized return (0) < risk-free (4%)
    });

    it('uses sample variance (n-1 denominator)', () => {
      // 2 returns: [0.03, -0.01] => mean = 0.01
      // sample variance = ((0.02)^2 + (-0.02)^2) / 1 = 0.0008
      // stdDev = sqrt(0.0008) = 0.028284
      // annualizedReturn = 0.01 * 252 = 2.52
      // annualizedStdDev = 0.028284 * sqrt(252) = 0.44899
      // sharpe = (2.52 - 0.04) / 0.44899 = 5.523
      const returns = [0.03, -0.01];
      const sharpe = calc.calculateSharpeRatio(returns);
      expect(sharpe).toBeCloseTo(5.523, 1);
    });
  });

  // ─── calculateSortinoRatio ───

  describe('calculateSortinoRatio', () => {
    it('returns 0 for empty returns', () => {
      expect(calc.calculateSortinoRatio([])).toBe(0);
    });

    it('returns 0 for single return', () => {
      expect(calc.calculateSortinoRatio([0.01])).toBe(0);
    });

    it('returns Infinity when all returns are positive', () => {
      const returns = [0.01, 0.02, 0.01, 0.02];
      const sortino = calc.calculateSortinoRatio(returns);
      expect(sortino).toBe(Infinity);
    });

    it('calculates correct Sortino for mixed returns', () => {
      // Returns: [0.01, -0.02, 0.03, -0.01, 0.02]
      // mean = (0.01 - 0.02 + 0.03 - 0.01 + 0.02) / 5 = 0.03/5 = 0.006
      // negativeReturns = [-0.02, -0.01]
      // downsideVariance = (0.0004 + 0.0001) / 5 = 0.0001
      // downsideDev = 0.01
      // annualizedReturn = 0.006 * 252 = 1.512
      // annualizedDownside = 0.01 * sqrt(252) = 0.158745
      // sortino = (1.512 - 0.04) / 0.158745 = 9.273
      const returns = [0.01, -0.02, 0.03, -0.01, 0.02];
      const sortino = calc.calculateSortinoRatio(returns);
      expect(sortino).toBeCloseTo(9.273, 1);
    });

    it('Sortino is higher than Sharpe when downside deviation is less than total deviation', () => {
      // Mostly positive returns with one small negative
      const returns = [0.02, 0.03, 0.01, 0.02, -0.005, 0.02, 0.03, 0.01];
      const sharpe = calc.calculateSharpeRatio(returns);
      const sortino = calc.calculateSortinoRatio(returns);
      expect(sortino).toBeGreaterThan(sharpe);
    });
  });

  // ─── calculateCalmarRatio ───

  describe('calculateCalmarRatio', () => {
    it('returns 0 when maxDrawdown is 0', () => {
      const returns = [0.001, 0.002, 0.001];
      expect(calc.calculateCalmarRatio(returns, 0)).toBe(0);
    });

    it('calculates correct Calmar ratio', () => {
      // mean = 0.0015, annualizedReturn = 0.0015 * 252 = 0.378
      // maxDrawdown = 0.1
      // calmar = 0.378 / 0.1 = 3.78
      const returns = [0.001, 0.002, 0.001, 0.002];
      const calmar = calc.calculateCalmarRatio(returns, 0.1);
      expect(calmar).toBeCloseTo(3.78, 2);
    });

    it('negative annualized return yields negative Calmar', () => {
      const returns = [-0.01, -0.02, -0.01, -0.02];
      const calmar = calc.calculateCalmarRatio(returns, 0.2);
      expect(calmar).toBeLessThan(0);
    });

    it('handles negative maxDrawdown by using absolute value', () => {
      const returns = [0.001, 0.002];
      // annualizedReturn = 0.0015 * 252 = 0.378
      // calmar = 0.378 / |-0.1| = 3.78
      const calmar = calc.calculateCalmarRatio(returns, -0.1);
      expect(calmar).toBeCloseTo(3.78, 2);
    });
  });

  // ─── calculateMaxDrawdown ───

  describe('calculateMaxDrawdown', () => {
    it('returns 0 for single value', () => {
      const result = calc.calculateMaxDrawdown([100]);
      expect(result.maxDrawdown).toBe(0);
      expect(result.maxDrawdownDuration).toBe(0);
    });

    it('returns 0 for empty array', () => {
      const result = calc.calculateMaxDrawdown([]);
      expect(result.maxDrawdown).toBe(0);
      expect(result.maxDrawdownDuration).toBe(0);
    });

    it('monotonically increasing curve has zero drawdown', () => {
      const result = calc.calculateMaxDrawdown([100, 110, 120, 130, 140]);
      expect(result.maxDrawdown).toBe(0);
      expect(result.maxDrawdownDuration).toBe(0);
    });

    it('calculates correct max drawdown from known sequence', () => {
      // [100, 110, 105, 120, 90, 95]
      // Peak at 110, drops to 105: dd = 5/110 = 0.04545 (recovers at 120)
      // Peak at 120, drops to 90: dd = 30/120 = 0.25 (still in dd at end)
      const result = calc.calculateMaxDrawdown([100, 110, 105, 120, 90, 95]);
      expect(result.maxDrawdown).toBeCloseTo(0.25, 4);
    });

    it('tracks drawdown duration correctly', () => {
      // [100, 110, 105, 120, 90, 95]
      // First DD: index 2 to recovery at index 3 => duration 1
      // Second DD: index 4 to end => duration 6-4 = 2
      // maxDDDuration = 2
      const result = calc.calculateMaxDrawdown([100, 110, 105, 120, 90, 95]);
      expect(result.maxDrawdownDuration).toBe(2);
    });

    it('handles sustained drawdown', () => {
      // Equity drops and never recovers
      // [100, 90, 80, 70, 60]
      // Peak at 100, worst at 60: dd = 40/100 = 0.4
      // Duration = 5 - 1 = 4 (from index 1 to end)
      const result = calc.calculateMaxDrawdown([100, 90, 80, 70, 60]);
      expect(result.maxDrawdown).toBeCloseTo(0.4, 4);
      expect(result.maxDrawdownDuration).toBe(4);
    });

    it('handles recovery followed by deeper drawdown', () => {
      // [100, 80, 100, 60, 100]
      // First DD: peak=100, low=80, dd=0.2, recovers at index 2 (100>100 is false, =100)
      // Wait, 100 > 100 is false, so still in drawdown at index 2
      // Let's use: [100, 80, 101, 60, 101]
      // i=1: 80<100, dd=0.2, inDD=true, start=1
      // i=2: 101>100, peak=101, duration=2-1=1, inDD=false
      // i=3: 60<101, dd=41/101=0.406, inDD=true, start=3
      // i=4: 101>101 false (equal), dd=(101-101)/101=0, maxDD still 0.406
      // Actually 101 > 101 is false, so:
      // i=4: 101 is NOT > 101, dd = 0/101 = 0. But inDrawdown=true stays.
      // End: duration = 5-3=2
      const result = calc.calculateMaxDrawdown([100, 80, 101, 60, 101]);
      expect(result.maxDrawdown).toBeCloseTo(41 / 101, 4);
      expect(result.maxDrawdownDuration).toBe(2);
    });

    it('handles flat equity (no drawdown)', () => {
      const result = calc.calculateMaxDrawdown([100, 100, 100, 100]);
      // 100 > 100 is false, so dd = 0/100 = 0 for each step
      // inDrawdown will be set at i=1 but dd=0
      expect(result.maxDrawdown).toBe(0);
    });
  });

  // ─── calculateTradeStats ───

  describe('calculateTradeStats', () => {
    it('returns zeros for empty trades', () => {
      const result = calc.calculateTradeStats([]);
      expect(result.winRate).toBe(0);
      expect(result.profitFactor).toBe(0);
    });

    it('all wins: winRate = 1, profitFactor = Infinity', () => {
      const result = calc.calculateTradeStats([100, 200, 300]);
      expect(result.winRate).toBe(1);
      expect(result.profitFactor).toBe(Infinity);
    });

    it('all losses: winRate = 0, profitFactor = 0', () => {
      const result = calc.calculateTradeStats([-100, -200, -50]);
      expect(result.winRate).toBe(0);
      expect(result.profitFactor).toBe(0);
    });

    it('mixed trades: correct winRate and profitFactor', () => {
      // Wins: [100, 200] => totalProfit = 300
      // Losses: [-50, -100] => totalLoss = 150
      // winRate = 2/4 = 0.5
      // profitFactor = 300/150 = 2
      const result = calc.calculateTradeStats([100, -50, 200, -100]);
      expect(result.winRate).toBe(0.5);
      expect(result.profitFactor).toBe(2);
    });

    it('handles zero PnL trades (not counted as win)', () => {
      // Zero is not > 0 (not a win) and not < 0 (not a loss)
      const result = calc.calculateTradeStats([100, 0, -50]);
      expect(result.winRate).toBeCloseTo(1 / 3, 4);
      // totalProfit = 100, totalLoss = 50, profitFactor = 2
      expect(result.profitFactor).toBe(2);
    });

    it('single winning trade', () => {
      const result = calc.calculateTradeStats([500]);
      expect(result.winRate).toBe(1);
      expect(result.profitFactor).toBe(Infinity);
    });

    it('single losing trade', () => {
      const result = calc.calculateTradeStats([-500]);
      expect(result.winRate).toBe(0);
      expect(result.profitFactor).toBe(0);
    });
  });

  // ─── calculate (full analytics) ───

  describe('calculate', () => {
    it('returns all required fields', () => {
      const dailyReturns = [0.01, -0.005, 0.008, -0.003, 0.012];
      const equityCurve = [10000, 10100, 10049.5, 10130, 10099.6, 10221];
      const tradePnls = [100, -50, 200, -30, 150];

      const result = calc.calculate(dailyReturns, equityCurve, tradePnls);

      expect(result).toHaveProperty('sharpeRatio');
      expect(result).toHaveProperty('sortinoRatio');
      expect(result).toHaveProperty('calmarRatio');
      expect(result).toHaveProperty('maxDrawdown');
      expect(result).toHaveProperty('maxDrawdownDuration');
      expect(result).toHaveProperty('annualizedReturn');
      expect(result).toHaveProperty('volatility');
      expect(result).toHaveProperty('winRate');
      expect(result).toHaveProperty('profitFactor');
      expect(result).toHaveProperty('totalTrades');
    });

    it('totalTrades matches tradePnls length', () => {
      const result = calc.calculate(
        [0.01, -0.01],
        [100, 101, 100],
        [50, -20, 30, -10, 40],
      );
      expect(result.totalTrades).toBe(5);
    });

    it('annualizedReturn is mean * 252', () => {
      const dailyReturns = [0.002, 0.004, 0.001, 0.003];
      const mean = (0.002 + 0.004 + 0.001 + 0.003) / 4;  // 0.0025
      const result = calc.calculate(dailyReturns, [100, 100.2, 100.6, 100.7, 101], []);
      expect(result.annualizedReturn).toBeCloseTo(mean * 252, 4);
    });

    it('volatility is annualized sample stddev', () => {
      const dailyReturns = [0.01, -0.01, 0.01, -0.01];
      const mean = 0;
      // sample variance = (4 * 0.0001) / 3 = 0.000133
      // stdDev = 0.01155
      // annualized vol = 0.01155 * sqrt(252) = 0.1833
      const result = calc.calculate(dailyReturns, [100, 101, 100, 101, 100], []);
      expect(result.volatility).toBeCloseTo(0.01 * Math.sqrt(4 / 3) * Math.sqrt(252), 2);
    });

    it('uses correct maxDrawdown in calmarRatio', () => {
      const dailyReturns = [0.001, 0.002, -0.01, 0.003];
      const equityCurve = [100, 100.1, 100.3, 99.3, 99.6];
      // Peak at 100.3, low at 99.3 => dd = 1/100.3 = 0.00997
      const result = calc.calculate(dailyReturns, equityCurve, []);

      const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
      const annualizedReturn = mean * 252;
      const expectedCalmar = annualizedReturn / result.maxDrawdown;
      expect(result.calmarRatio).toBeCloseTo(expectedCalmar, 4);
    });

    it('handles empty daily returns gracefully', () => {
      const result = calc.calculate([], [100], [50, -20]);
      expect(result.sharpeRatio).toBe(0);
      expect(result.sortinoRatio).toBe(0);
      expect(result.annualizedReturn).toBe(0);
      expect(result.volatility).toBe(0);
      expect(result.totalTrades).toBe(2);
    });

    it('handles empty equity curve', () => {
      const result = calc.calculate([0.01, -0.01], [], []);
      expect(result.maxDrawdown).toBe(0);
      expect(result.maxDrawdownDuration).toBe(0);
    });
  });

  // ─── Custom risk-free rate ───

  describe('custom risk-free rate', () => {
    it('default risk-free rate is 0.04', () => {
      const defaultCalc = new PortfolioAnalyticsCalculator();
      // With mean=0, annualizedReturn=0, sharpe = (0 - 0.04) / annualizedStdDev < 0
      const sharpe = defaultCalc.calculateSharpeRatio([0.01, -0.01, 0.01, -0.01]);
      expect(sharpe).toBeLessThan(0);
    });

    it('zero risk-free rate changes Sharpe', () => {
      const zeroRfCalc = new PortfolioAnalyticsCalculator(0);
      // With mean=0, annualizedReturn=0, sharpe = (0 - 0) / annualizedStdDev = 0
      const sharpe = zeroRfCalc.calculateSharpeRatio([0.01, -0.01, 0.01, -0.01]);
      expect(sharpe).toBe(0);
    });

    it('higher risk-free rate lowers Sharpe', () => {
      const lowRf = new PortfolioAnalyticsCalculator(0.02);
      const highRf = new PortfolioAnalyticsCalculator(0.10);
      const returns = [0.002, 0.003, 0.001, 0.004, 0.002];

      const sharpeLow = lowRf.calculateSharpeRatio(returns);
      const sharpeHigh = highRf.calculateSharpeRatio(returns);

      expect(sharpeLow).toBeGreaterThan(sharpeHigh);
    });
  });
});
