export interface ReportData {
  startDate: string;    // ISO date
  endDate: string;      // ISO date
  reportType: 'daily' | 'weekly' | 'monthly';

  // Performance
  startingValue: number;
  endingValue: number;
  absolutePnl: number;
  percentPnl: number;

  // Trading
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;

  // Risk
  maxDrawdown: number;
  sharpeRatio: number;
  sortinoRatio: number;

  // Top performers
  bestTrade: { pair: string; pnl: number } | null;
  worstTrade: { pair: string; pnl: number } | null;

  // Per-pair breakdown
  pairBreakdown: Array<{
    pair: string;
    trades: number;
    pnl: number;
    winRate: number;
  }>;
}

export class ReportGenerator {
  // Generate a report from raw data
  generateReport(data: {
    startDate: string;
    endDate: string;
    reportType: 'daily' | 'weekly' | 'monthly';
    startingValue: number;
    endingValue: number;
    trades: Array<{ pair: string; pnl: number; timestamp: number }>;
    dailyReturns: number[];
  }): ReportData {
    const trades = data.trades;
    const wins = trades.filter(t => t.pnl > 0);
    const losses = trades.filter(t => t.pnl < 0);

    const totalProfit = wins.reduce((s, t) => s + t.pnl, 0);
    const totalLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));

    // Per-pair breakdown
    const pairMap = new Map<string, { trades: number; wins: number; pnl: number }>();
    for (const trade of trades) {
      const entry = pairMap.get(trade.pair) || { trades: 0, wins: 0, pnl: 0 };
      entry.trades++;
      if (trade.pnl > 0) entry.wins++;
      entry.pnl += trade.pnl;
      pairMap.set(trade.pair, entry);
    }

    const pairBreakdown = Array.from(pairMap.entries()).map(([pair, stats]) => ({
      pair,
      trades: stats.trades,
      pnl: stats.pnl,
      winRate: stats.trades > 0 ? stats.wins / stats.trades : 0,
    }));

    // Best/worst trades
    const sortedByPnl = [...trades].sort((a, b) => b.pnl - a.pnl);

    // Sharpe from daily returns (annualized, no risk-free rate)
    const mean = data.dailyReturns.length > 0 ?
      data.dailyReturns.reduce((s, r) => s + r, 0) / data.dailyReturns.length : 0;
    const variance = data.dailyReturns.length > 1 ?
      data.dailyReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (data.dailyReturns.length - 1) : 0;
    const stdDev = Math.sqrt(variance);
    const sharpeSimple = stdDev > 0 ? (mean * 252) / (stdDev * Math.sqrt(252)) : 0;

    // Sortino from daily returns (annualized, no risk-free rate)
    const negReturns = data.dailyReturns.filter(r => r < 0);
    const downsideVar = negReturns.length > 0 ?
      negReturns.reduce((s, r) => s + r ** 2, 0) / data.dailyReturns.length : 0;
    const downsideDev = Math.sqrt(downsideVar);
    const sortino = downsideDev > 0 ? (mean * 252) / (downsideDev * Math.sqrt(252)) : 0;

    // Max drawdown from daily returns
    let peak = data.startingValue;
    let maxDD = 0;
    let currentValue = data.startingValue;
    for (const ret of data.dailyReturns) {
      currentValue *= (1 + ret);
      if (currentValue > peak) peak = currentValue;
      const dd = (peak - currentValue) / peak;
      if (dd > maxDD) maxDD = dd;
    }

    return {
      startDate: data.startDate,
      endDate: data.endDate,
      reportType: data.reportType,
      startingValue: data.startingValue,
      endingValue: data.endingValue,
      absolutePnl: data.endingValue - data.startingValue,
      percentPnl: data.startingValue > 0 ? ((data.endingValue - data.startingValue) / data.startingValue) * 100 : 0,
      totalTrades: trades.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRate: trades.length > 0 ? wins.length / trades.length : 0,
      profitFactor: totalLoss > 0 ? totalProfit / totalLoss : (totalProfit > 0 ? Infinity : 0),
      maxDrawdown: maxDD,
      sharpeRatio: sharpeSimple,
      sortinoRatio: sortino,
      bestTrade: sortedByPnl.length > 0 ? { pair: sortedByPnl[0].pair, pnl: sortedByPnl[0].pnl } : null,
      worstTrade: sortedByPnl.length > 0 ? { pair: sortedByPnl[sortedByPnl.length - 1].pair, pnl: sortedByPnl[sortedByPnl.length - 1].pnl } : null,
      pairBreakdown,
    };
  }

  // Format report as Markdown
  toMarkdown(report: ReportData): string {
    const lines: string[] = [];
    const typeLabel = report.reportType === 'daily' ? 'Daily' : report.reportType === 'weekly' ? 'Weekly' : 'Monthly';

    lines.push(`# ${typeLabel} Trading Report`);
    lines.push(`**Period:** ${report.startDate} to ${report.endDate}`);
    lines.push('');
    lines.push('## Performance');
    lines.push(`- Starting Value: $${report.startingValue.toFixed(2)}`);
    lines.push(`- Ending Value: $${report.endingValue.toFixed(2)}`);
    lines.push(`- P&L: $${report.absolutePnl.toFixed(2)} (${report.percentPnl.toFixed(2)}%)`);
    lines.push('');
    lines.push('## Trading Activity');
    lines.push(`- Total Trades: ${report.totalTrades}`);
    lines.push(`- Win Rate: ${(report.winRate * 100).toFixed(1)}%`);
    lines.push(`- Profit Factor: ${report.profitFactor === Infinity ? '\u221E' : report.profitFactor.toFixed(2)}`);
    lines.push('');
    lines.push('## Risk Metrics');
    lines.push(`- Max Drawdown: ${(report.maxDrawdown * 100).toFixed(2)}%`);
    lines.push(`- Sharpe Ratio: ${report.sharpeRatio.toFixed(2)}`);
    lines.push(`- Sortino Ratio: ${report.sortinoRatio.toFixed(2)}`);

    if (report.bestTrade) {
      lines.push('');
      lines.push('## Notable Trades');
      lines.push(`- Best: ${report.bestTrade.pair} ($${report.bestTrade.pnl.toFixed(2)})`);
      if (report.worstTrade) {
        lines.push(`- Worst: ${report.worstTrade.pair} ($${report.worstTrade.pnl.toFixed(2)})`);
      }
    }

    if (report.pairBreakdown.length > 0) {
      lines.push('');
      lines.push('## Pair Breakdown');
      lines.push('| Pair | Trades | P&L | Win Rate |');
      lines.push('|------|--------|-----|----------|');
      for (const p of report.pairBreakdown) {
        lines.push(`| ${p.pair} | ${p.trades} | $${p.pnl.toFixed(2)} | ${(p.winRate * 100).toFixed(1)}% |`);
      }
    }

    return lines.join('\n');
  }
}
