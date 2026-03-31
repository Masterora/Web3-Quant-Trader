import { describe, it, expect, beforeEach } from 'vitest';
import { ReportGenerator, ReportData } from '../reports/report-generator';

describe('ReportGenerator', () => {
  let generator: ReportGenerator;

  beforeEach(() => {
    generator = new ReportGenerator();
  });

  describe('generateReport', () => {
    it('should calculate correct absolute and percent P&L', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-02',
        reportType: 'daily',
        startingValue: 10000,
        endingValue: 10500,
        trades: [
          { pair: 'BTC/USDT', pnl: 500, timestamp: 1 },
        ],
        dailyReturns: [0.05],
      });

      expect(report.absolutePnl).toBe(500);
      expect(report.percentPnl).toBe(5);
    });

    it('should calculate correct win rate', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10200,
        trades: [
          { pair: 'BTC/USDT', pnl: 300, timestamp: 1 },
          { pair: 'ETH/USDT', pnl: -100, timestamp: 2 },
          { pair: 'BTC/USDT', pnl: 50, timestamp: 3 },
          { pair: 'SOL/USDT', pnl: -50, timestamp: 4 },
        ],
        dailyReturns: [0.01, -0.005, 0.003, 0.002, -0.001, 0.01],
      });

      expect(report.winRate).toBe(0.5);
      expect(report.winningTrades).toBe(2);
      expect(report.losingTrades).toBe(2);
    });

    it('should calculate correct profit factor', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10200,
        trades: [
          { pair: 'BTC/USDT', pnl: 300, timestamp: 1 },
          { pair: 'ETH/USDT', pnl: -100, timestamp: 2 },
        ],
        dailyReturns: [0.02, -0.005],
      });

      expect(report.profitFactor).toBe(3); // 300 / 100
    });

    it('should handle no trades (empty)', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-02',
        reportType: 'daily',
        startingValue: 10000,
        endingValue: 10000,
        trades: [],
        dailyReturns: [],
      });

      expect(report.totalTrades).toBe(0);
      expect(report.winRate).toBe(0);
      expect(report.profitFactor).toBe(0);
      expect(report.bestTrade).toBeNull();
      expect(report.worstTrade).toBeNull();
      expect(report.pairBreakdown).toEqual([]);
      expect(report.absolutePnl).toBe(0);
      expect(report.percentPnl).toBe(0);
    });

    it('should identify best and worst trades', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10300,
        trades: [
          { pair: 'BTC/USDT', pnl: 500, timestamp: 1 },
          { pair: 'ETH/USDT', pnl: -200, timestamp: 2 },
          { pair: 'SOL/USDT', pnl: 100, timestamp: 3 },
        ],
        dailyReturns: [0.03, -0.01, 0.005],
      });

      expect(report.bestTrade).toEqual({ pair: 'BTC/USDT', pnl: 500 });
      expect(report.worstTrade).toEqual({ pair: 'ETH/USDT', pnl: -200 });
    });

    it('should compute per-pair breakdown', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10400,
        trades: [
          { pair: 'BTC/USDT', pnl: 300, timestamp: 1 },
          { pair: 'BTC/USDT', pnl: -100, timestamp: 2 },
          { pair: 'ETH/USDT', pnl: 200, timestamp: 3 },
        ],
        dailyReturns: [0.02, -0.005, 0.01],
      });

      expect(report.pairBreakdown).toHaveLength(2);

      const btc = report.pairBreakdown.find(p => p.pair === 'BTC/USDT');
      expect(btc).toBeDefined();
      expect(btc!.trades).toBe(2);
      expect(btc!.pnl).toBe(200);
      expect(btc!.winRate).toBe(0.5);

      const eth = report.pairBreakdown.find(p => p.pair === 'ETH/USDT');
      expect(eth).toBeDefined();
      expect(eth!.trades).toBe(1);
      expect(eth!.pnl).toBe(200);
      expect(eth!.winRate).toBe(1);
    });

    it('should calculate correct percentage PnL', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-31',
        reportType: 'monthly',
        startingValue: 20000,
        endingValue: 22000,
        trades: [
          { pair: 'BTC/USDT', pnl: 2000, timestamp: 1 },
        ],
        dailyReturns: [0.01, 0.005, 0.003, 0.002],
      });

      expect(report.percentPnl).toBe(10); // (22000 - 20000) / 20000 * 100
    });

    it('should calculate maxDrawdown from daily returns', () => {
      // Start at 10000, go up to 10500, then drop to 9975 (dd = 525/10500 = 5%)
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-05',
        reportType: 'daily',
        startingValue: 10000,
        endingValue: 9975,
        trades: [],
        dailyReturns: [0.05, -0.03, -0.02], // 10000 -> 10500 -> 10185 -> 9981.3
      });

      // Peak at 10500. After -3%: 10500*0.97=10185, dd=(10500-10185)/10500=0.03
      // After -2%: 10185*0.98=9981.3, dd=(10500-9981.3)/10500=0.04940...
      expect(report.maxDrawdown).toBeCloseTo(0.04943, 3);
    });

    it('should handle all winning trades (profitFactor = Infinity)', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10600,
        trades: [
          { pair: 'BTC/USDT', pnl: 300, timestamp: 1 },
          { pair: 'ETH/USDT', pnl: 200, timestamp: 2 },
          { pair: 'SOL/USDT', pnl: 100, timestamp: 3 },
        ],
        dailyReturns: [0.02, 0.01, 0.005],
      });

      expect(report.profitFactor).toBe(Infinity);
      expect(report.winRate).toBe(1);
      expect(report.losingTrades).toBe(0);
    });

    it('should handle all losing trades', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 9500,
        trades: [
          { pair: 'BTC/USDT', pnl: -300, timestamp: 1 },
          { pair: 'ETH/USDT', pnl: -200, timestamp: 2 },
        ],
        dailyReturns: [-0.03, -0.02],
      });

      expect(report.profitFactor).toBe(0);
      expect(report.winRate).toBe(0);
      expect(report.winningTrades).toBe(0);
      expect(report.losingTrades).toBe(2);
    });

    it('should set Sharpe ratio to 0 when there are no daily returns', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-02',
        reportType: 'daily',
        startingValue: 10000,
        endingValue: 10000,
        trades: [],
        dailyReturns: [],
      });

      expect(report.sharpeRatio).toBe(0);
      expect(report.sortinoRatio).toBe(0);
    });

    it('should compute Sharpe ratio correctly for positive returns', () => {
      // Consistent positive returns should yield a positive Sharpe
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-10',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10500,
        trades: [],
        dailyReturns: [0.01, 0.02, 0.015, 0.008, 0.012, 0.01, 0.009],
      });

      expect(report.sharpeRatio).toBeGreaterThan(0);
    });

    it('should compute Sortino ratio correctly with negative returns', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-10',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10200,
        trades: [],
        dailyReturns: [0.02, -0.01, 0.03, -0.005, 0.015],
      });

      expect(report.sortinoRatio).toBeGreaterThan(0);
    });

    it('should handle zero starting value gracefully', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-02',
        reportType: 'daily',
        startingValue: 0,
        endingValue: 100,
        trades: [],
        dailyReturns: [],
      });

      expect(report.percentPnl).toBe(0);
      expect(report.absolutePnl).toBe(100);
    });

    it('should set correct report type', () => {
      for (const reportType of ['daily', 'weekly', 'monthly'] as const) {
        const report = generator.generateReport({
          startDate: '2025-01-01',
          endDate: '2025-01-02',
          reportType,
          startingValue: 10000,
          endingValue: 10000,
          trades: [],
          dailyReturns: [],
        });
        expect(report.reportType).toBe(reportType);
      }
    });

    it('should handle breakeven trades (pnl = 0) as neither win nor loss', () => {
      const report = generator.generateReport({
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10100,
        trades: [
          { pair: 'BTC/USDT', pnl: 100, timestamp: 1 },
          { pair: 'ETH/USDT', pnl: 0, timestamp: 2 },
        ],
        dailyReturns: [0.005, 0.005],
      });

      expect(report.totalTrades).toBe(2);
      expect(report.winningTrades).toBe(1);
      expect(report.losingTrades).toBe(0);
      // winRate = 1/2 = 0.5
      expect(report.winRate).toBe(0.5);
    });
  });

  describe('toMarkdown', () => {
    function makeReport(overrides: Partial<ReportData> = {}): ReportData {
      return {
        startDate: '2025-01-01',
        endDate: '2025-01-07',
        reportType: 'weekly',
        startingValue: 10000,
        endingValue: 10500,
        absolutePnl: 500,
        percentPnl: 5,
        totalTrades: 4,
        winningTrades: 3,
        losingTrades: 1,
        winRate: 0.75,
        profitFactor: 3.0,
        maxDrawdown: 0.02,
        sharpeRatio: 1.5,
        sortinoRatio: 2.0,
        bestTrade: { pair: 'BTC/USDT', pnl: 300 },
        worstTrade: { pair: 'ETH/USDT', pnl: -100 },
        pairBreakdown: [
          { pair: 'BTC/USDT', trades: 2, pnl: 400, winRate: 1 },
          { pair: 'ETH/USDT', trades: 2, pnl: 100, winRate: 0.5 },
        ],
        ...overrides,
      };
    }

    it('should include correct section headers', () => {
      const md = generator.toMarkdown(makeReport());

      expect(md).toContain('# Weekly Trading Report');
      expect(md).toContain('## Performance');
      expect(md).toContain('## Trading Activity');
      expect(md).toContain('## Risk Metrics');
      expect(md).toContain('## Notable Trades');
      expect(md).toContain('## Pair Breakdown');
    });

    it('should include performance data', () => {
      const md = generator.toMarkdown(makeReport());

      expect(md).toContain('Starting Value: $10000.00');
      expect(md).toContain('Ending Value: $10500.00');
      expect(md).toContain('P&L: $500.00 (5.00%)');
    });

    it('should include pair breakdown table', () => {
      const md = generator.toMarkdown(makeReport());

      expect(md).toContain('| Pair | Trades | P&L | Win Rate |');
      expect(md).toContain('| BTC/USDT | 2 | $400.00 | 100.0% |');
      expect(md).toContain('| ETH/USDT | 2 | $100.00 | 50.0% |');
    });

    it('should handle empty report (no trades)', () => {
      const md = generator.toMarkdown(makeReport({
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        winRate: 0,
        profitFactor: 0,
        bestTrade: null,
        worstTrade: null,
        pairBreakdown: [],
      }));

      expect(md).toContain('Total Trades: 0');
      expect(md).toContain('Win Rate: 0.0%');
      expect(md).not.toContain('## Notable Trades');
      expect(md).not.toContain('## Pair Breakdown');
    });

    it('should show correct labels for daily, weekly, monthly', () => {
      const daily = generator.toMarkdown(makeReport({ reportType: 'daily' }));
      expect(daily).toContain('# Daily Trading Report');

      const weekly = generator.toMarkdown(makeReport({ reportType: 'weekly' }));
      expect(weekly).toContain('# Weekly Trading Report');

      const monthly = generator.toMarkdown(makeReport({ reportType: 'monthly' }));
      expect(monthly).toContain('# Monthly Trading Report');
    });

    it('should display infinity symbol for infinite profit factor', () => {
      const md = generator.toMarkdown(makeReport({ profitFactor: Infinity }));
      expect(md).toContain('Profit Factor: \u221E');
    });

    it('should include risk metrics', () => {
      const md = generator.toMarkdown(makeReport());

      expect(md).toContain('Max Drawdown: 2.00%');
      expect(md).toContain('Sharpe Ratio: 1.50');
      expect(md).toContain('Sortino Ratio: 2.00');
    });

    it('should include notable trades with correct formatting', () => {
      const md = generator.toMarkdown(makeReport());

      expect(md).toContain('Best: BTC/USDT ($300.00)');
      expect(md).toContain('Worst: ETH/USDT ($-100.00)');
    });

    it('should include period dates', () => {
      const md = generator.toMarkdown(makeReport());
      expect(md).toContain('**Period:** 2025-01-01 to 2025-01-07');
    });
  });
});
