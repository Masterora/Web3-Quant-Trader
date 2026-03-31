import { getLogger } from '../utils/logger';
import { getConfig } from '../config';
import { PriceFeed } from '../dex/price-feed';
import { PortfolioSnapshot, Position } from '../utils/types';
import { getOpenPositions, getRecentTrades, getLatestSnapshot, getDailyStats } from '../data/database';

/**
 * 投资组合管理器 - 跟踪资产、计算盈亏、生成报告
 */
export class PortfolioManager {
  private priceFeed: PriceFeed;
  private logger = getLogger();
  private initialValue: number;
  private paperCash: number;

  // Performance optimization: cache the paper cash calculation
  private cachedPaperCash: number | null = null;

  constructor(priceFeed: PriceFeed) {
    this.priceFeed = priceFeed;
    const config = getConfig();
    this.initialValue = config.initialCapital ?? 10000;
    this.paperCash = this.initialValue;
  }

  /**
   * Invalidate the cached paper cash value.
   * Call this when a new trade happens so the next calculation is fresh.
   */
  invalidateCashCache(): void {
    this.cachedPaperCash = null;
  }

  /**
   * 创建当前投资组合快照
   */
  async createSnapshot(): Promise<PortfolioSnapshot> {
    const positions = getOpenPositions();
    const config = getConfig();

    // 更新所有持仓的当前价格
    let positionsValueUSD = 0;
    for (const pos of positions) {
      const price = this.priceFeed.getPrice(pos.pair);
      if (price) {
        pos.currentPrice = price;
        pos.valueUSD = pos.amount * price;
        pos.unrealizedPnl = (price - pos.entryPrice) * pos.amount;
        pos.unrealizedPnlPercent = ((price - pos.entryPrice) / pos.entryPrice) * 100;
      }
      positionsValueUSD += pos.valueUSD;
    }

    // 计算现金余额
    let cashUSD: number;
    if (config.mode === 'paper') {
      cashUSD = this.calculatePaperCash();
    } else {
      cashUSD = await this.calculateLiveCash();
    }

    const totalValueUSD = cashUSD + positionsValueUSD;

    // 计算总盈亏
    const totalPnl = totalValueUSD - this.initialValue;
    const totalPnlPercent = (totalPnl / this.initialValue) * 100;

    // 计算日内盈亏
    const prevSnapshot = getLatestSnapshot();
    const dayStartValue = prevSnapshot?.totalValueUSD || this.initialValue;
    const dailyPnl = totalValueUSD - dayStartValue;
    const dailyPnlPercent = dayStartValue > 0 ? (dailyPnl / dayStartValue) * 100 : 0;

    // 计算胜率
    const { winRate, totalTrades } = this.calculateWinRate();

    // 计算最大回撤
    const maxDrawdown = this.calculateMaxDrawdown(totalValueUSD);

    // 计算夏普比率
    const sharpeRatio = this.calculateSharpeRatio();

    return {
      timestamp: Date.now(),
      totalValueUSD,
      cashUSD,
      positionsValueUSD,
      positions,
      dailyPnl,
      dailyPnlPercent,
      totalPnl,
      totalPnlPercent,
      maxDrawdown,
      winRate,
      totalTrades,
      sharpeRatio,
    };
  }

  getLatestSnapshot(): PortfolioSnapshot | null {
    return getLatestSnapshot();
  }

  private calculatePaperCash(): number {
    // Return cached value if available
    if (this.cachedPaperCash !== null) {
      return this.cachedPaperCash;
    }

    // 获取所有交易（不限制数量），按时间正序回放计算余额
    const trades = getRecentTrades(1000000);
    let cash = this.initialValue;

    for (const trade of trades.reverse()) {
      if (trade.status !== 'confirmed') continue;
      if (trade.side === 'BUY') {
        cash -= trade.valueUSD + trade.fee;
      } else {
        cash += trade.valueUSD - trade.fee;
      }
    }

    this.cachedPaperCash = Math.max(0, cash);
    return this.cachedPaperCash;
  }

  private async calculateLiveCash(): Promise<number> {
    // 在实盘模式下，获取稳定币余额作为现金
    let totalCash = 0;
    const config = getConfig();

    for (const [network] of Object.entries(config.networks)) {
      try {
        const balances = await this.priceFeed.getBalances(network);
        for (const [, info] of balances) {
          // 简化: 将非仓位代币视为现金
          // 实际应用中需要更复杂的逻辑
          if (info.symbol === 'USDC' || info.symbol === 'USDT' || info.symbol === 'DAI' || info.symbol === 'BUSD') {
            const value = Number(info.balance) / Math.pow(10, info.decimals);
            totalCash += value;
          }
        }
      } catch {
        // ignore
      }
    }

    return totalCash;
  }

  private calculateWinRate(): { winRate: number; totalTrades: number } {
    const trades = getRecentTrades(10000);
    const sellTrades = trades.filter(t => t.side === 'SELL' && t.status === 'confirmed');

    if (sellTrades.length === 0) return { winRate: 0, totalTrades: trades.filter(t => t.status === 'confirmed').length };

    // 简化: 对比卖出和对应买入的盈利
    let wins = 0;
    for (const sell of sellTrades) {
      // 找对应的买入
      const buys = trades.filter(t => t.pair === sell.pair && t.side === 'BUY' && t.timestamp < sell.timestamp && t.status === 'confirmed');
      if (buys.length > 0) {
        const lastBuy = buys[buys.length - 1];
        if (sell.price > lastBuy.price) wins++;
      }
    }

    return {
      winRate: sellTrades.length > 0 ? (wins / sellTrades.length) * 100 : 0,
      totalTrades: trades.filter(t => t.status === 'confirmed').length,
    };
  }

  private calculateMaxDrawdown(currentValue: number): number {
    const dailyStatsArr = getDailyStats(365);
    if (dailyStatsArr.length === 0) return 0;

    let peak = this.initialValue;
    let maxDD = 0;

    for (const stat of dailyStatsArr) {
      if (stat.total_value_usd > peak) peak = stat.total_value_usd;
      const dd = ((peak - stat.total_value_usd) / peak) * 100;
      if (dd > maxDD) maxDD = dd;
    }

    // Also consider current value
    if (currentValue < peak) {
      const currentDD = ((peak - currentValue) / peak) * 100;
      if (currentDD > maxDD) maxDD = currentDD;
    }

    return maxDD;
  }

  private calculateSharpeRatio(): number {
    const dailyStatsArr = getDailyStats(30);
    if (dailyStatsArr.length < 7) return 0;

    const returns = dailyStatsArr.map(s => s.pnl_percent / 100);
    const avgReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((sum, r) => sum + Math.pow(r - avgReturn, 2), 0) / returns.length;
    const stdDev = Math.sqrt(variance);

    if (stdDev === 0) return 0;

    // Annualized Sharpe Ratio (risk-free rate ~4%)
    const riskFreeDaily = 0.04 / 365;
    return ((avgReturn - riskFreeDaily) / stdDev) * Math.sqrt(365);
  }

  /**
   * 生成日/周/月报告
   */
  generateReport(period: 'daily' | 'weekly' | 'monthly'): string {
    const snapshot = getLatestSnapshot();
    const positions = getOpenPositions();
    const trades = getRecentTrades(100);

    let report = `\n📊 **${period.toUpperCase()} REPORT** - ${new Date().toISOString().split('T')[0]}\n`;
    report += '─'.repeat(40) + '\n';

    if (snapshot) {
      report += `💰 Total Value: $${snapshot.totalValueUSD.toFixed(2)}\n`;
      report += `💵 Cash: $${snapshot.cashUSD.toFixed(2)}\n`;
      report += `📈 Positions: $${snapshot.positionsValueUSD.toFixed(2)}\n`;
      report += `📊 Total P&L: $${snapshot.totalPnl.toFixed(2)} (${snapshot.totalPnlPercent.toFixed(2)}%)\n`;
      report += `📅 Daily P&L: $${snapshot.dailyPnl.toFixed(2)} (${snapshot.dailyPnlPercent.toFixed(2)}%)\n`;
      report += `📉 Max Drawdown: ${snapshot.maxDrawdown.toFixed(2)}%\n`;
      report += `🎯 Win Rate: ${snapshot.winRate.toFixed(1)}%\n`;
      report += `📊 Sharpe Ratio: ${snapshot.sharpeRatio.toFixed(2)}\n`;
      report += `🔢 Total Trades: ${snapshot.totalTrades}\n`;
    }

    if (positions.length > 0) {
      report += '\n📌 **Open Positions:**\n';
      for (const pos of positions) {
        const pnlEmoji = pos.unrealizedPnl >= 0 ? '🟢' : '🔴';
        report += `  ${pnlEmoji} ${pos.pair}: ${pos.amount.toFixed(6)} @ $${pos.entryPrice.toFixed(2)} → $${pos.currentPrice.toFixed(2)} (${pos.unrealizedPnlPercent.toFixed(2)}%)\n`;
      }
    }

    return report;
  }
}
