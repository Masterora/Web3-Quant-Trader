import { getLogger } from '../utils/logger';
import { getConfig, RiskManagementConfig } from '../config';
import { Position, TradeSignal } from '../utils/types';
import { getOpenPositions, getTradesToday } from '../data/database';

/**
 * 风险管理器 - 控制仓位大小、止损、止盈、最大回撤等
 */
export class RiskManager {
  private config: RiskManagementConfig;
  private logger = getLogger();
  private lastTradeTime: Map<string, number> = new Map();
  private tradeCountPerHour: Map<string, number[]> = new Map();
  private peakPortfolioValue: number = 0;

  constructor() {
    this.config = getConfig().riskManagement;
  }

  /**
   * 检查是否允许执行交易
   */
  canTrade(signal: TradeSignal, portfolioValue: number, cashBalance: number): {
    allowed: boolean;
    reason: string;
    adjustedAmount?: number;
  } {
    // 1. 冷却时间检查
    const lastTrade = this.lastTradeTime.get(signal.pair);
    if (lastTrade) {
      const elapsed = (Date.now() - lastTrade) / 60000;
      if (elapsed < this.config.cooldownMinutes) {
        return {
          allowed: false,
          reason: `冷却时间: 距上次交易仅 ${elapsed.toFixed(1)} 分钟 (需 ${this.config.cooldownMinutes} 分钟)`,
        };
      }
    }

    // 2. 每小时交易次数限制
    const hourTrades = this.getTradesInLastHour(signal.pair);
    if (hourTrades >= this.config.maxTradesPerHour) {
      return {
        allowed: false,
        reason: `每小时交易次数达上限: ${hourTrades}/${this.config.maxTradesPerHour}`,
      };
    }

    // 3. 每日最大亏损检查
    const dailyPnlPercent = this.getDailyPnlPercent(portfolioValue);
    if (dailyPnlPercent <= -this.config.maxDailyLoss) {
      return {
        allowed: false,
        reason: `每日亏损达上限: ${dailyPnlPercent.toFixed(2)}% (限制: -${this.config.maxDailyLoss}%)`,
      };
    }

    // 4. 最大回撤检查
    if (this.peakPortfolioValue > 0) {
      const drawdown = ((this.peakPortfolioValue - portfolioValue) / this.peakPortfolioValue) * 100;
      if (drawdown >= this.config.maxDrawdown) {
        return {
          allowed: false,
          reason: `最大回撤达上限: ${drawdown.toFixed(2)}% (限制: ${this.config.maxDrawdown}%)`,
        };
      }
    }

    // 5. 买入时的额外检查
    if (signal.signal === 'BUY') {
      const positions = getOpenPositions();
      const totalExposure = positions.reduce((sum, p) => sum + p.valueUSD, 0);
      const exposurePercent = portfolioValue > 0 ? (totalExposure / portfolioValue) * 100 : 0;

      if (exposurePercent >= this.config.maxTotalExposure) {
        return {
          allowed: false,
          reason: `总敞口达上限: ${exposurePercent.toFixed(1)}% (限制: ${this.config.maxTotalExposure}%)`,
        };
      }

      const maxPositionValue = portfolioValue * (this.config.maxPositionPercent / 100);
      const existingPosition = positions.find(p => p.pair === signal.pair);
      const currentPositionValue = existingPosition ? existingPosition.valueUSD : 0;
      const availableForPosition = maxPositionValue - currentPositionValue;

      if (availableForPosition <= 0) {
        return {
          allowed: false,
          reason: `仓位已满: ${signal.pair} 当前持仓 $${currentPositionValue.toFixed(2)} (限制: $${maxPositionValue.toFixed(2)})`,
        };
      }

      if (cashBalance <= 0) {
        return { allowed: false, reason: '现金余额不足' };
      }
    }

    return { allowed: true, reason: 'OK' };
  }

  /**
   * 计算建议的交易数量（Kelly Criterion 简化版）
   */
  calculatePositionSize(signal: TradeSignal, portfolioValue: number, cashBalance: number): number {
    const maxPositionValue = portfolioValue * (this.config.maxPositionPercent / 100);
    const kellyFraction = signal.strength * 0.5; // 半 Kelly
    let positionValue = maxPositionValue * kellyFraction;

    positionValue = Math.min(positionValue, cashBalance * 0.95);
    positionValue = Math.max(positionValue, 10);

    return positionValue;
  }

  calculateStopLoss(entryPrice: number, side: 'LONG' | 'SHORT'): number {
    if (side === 'LONG') {
      return entryPrice * (1 - this.config.stopLossPercent / 100);
    }
    return entryPrice * (1 + this.config.stopLossPercent / 100);
  }

  calculateTakeProfit(entryPrice: number, side: 'LONG' | 'SHORT'): number {
    if (side === 'LONG') {
      return entryPrice * (1 + this.config.takeProfitPercent / 100);
    }
    return entryPrice * (1 - this.config.takeProfitPercent / 100);
  }

  /**
   * 检查持仓是否触发止损/止盈/追踪止损（支持 LONG 和 SHORT）
   */
  checkPositionRisk(position: Position, currentPrice: number): {
    action: 'CLOSE' | 'UPDATE' | 'HOLD';
    reason: string;
    newTrailingStop?: number;
  } {
    if (position.entryPrice <= 0) {
      return { action: 'HOLD', reason: '' };
    }

    const isLong = position.side === 'LONG';

    // 计算盈亏百分比（LONG: 涨=赚, SHORT: 跌=赚）
    const pnlPercent = isLong
      ? ((currentPrice - position.entryPrice) / position.entryPrice) * 100
      : ((position.entryPrice - currentPrice) / position.entryPrice) * 100;

    // 紧急止损
    if (-pnlPercent >= this.config.emergencyStopLoss) {
      return { action: 'CLOSE', reason: `紧急止损: 亏损 ${(-pnlPercent).toFixed(2)}%` };
    }

    // 止损
    if (isLong && currentPrice <= position.stopLoss && position.stopLoss > 0) {
      return { action: 'CLOSE', reason: `触发止损: $${currentPrice.toFixed(2)} <= $${position.stopLoss.toFixed(2)}` };
    }
    if (!isLong && currentPrice >= position.stopLoss && position.stopLoss > 0) {
      return { action: 'CLOSE', reason: `触发止损: $${currentPrice.toFixed(2)} >= $${position.stopLoss.toFixed(2)}` };
    }

    // 止盈
    if (isLong && position.takeProfit > 0 && currentPrice >= position.takeProfit) {
      return { action: 'CLOSE', reason: `触发止盈: $${currentPrice.toFixed(2)} >= $${position.takeProfit.toFixed(2)}` };
    }
    if (!isLong && position.takeProfit > 0 && currentPrice <= position.takeProfit) {
      return { action: 'CLOSE', reason: `触发止盈: $${currentPrice.toFixed(2)} <= $${position.takeProfit.toFixed(2)}` };
    }

    // 追踪止损更新（LONG: 价格创新高时上移；SHORT: 价格创新低时下移）
    if (isLong && currentPrice > position.highestPrice) {
      const newTrailingStop = currentPrice * (1 - this.config.trailingStopPercent / 100);
      if (newTrailingStop > position.trailingStop) {
        return {
          action: 'UPDATE',
          reason: `追踪止损上移: $${position.trailingStop.toFixed(2)} -> $${newTrailingStop.toFixed(2)}`,
          newTrailingStop,
        };
      }
    }
    if (!isLong && (position.highestPrice <= 0 || currentPrice < position.highestPrice)) {
      // For SHORT, "highestPrice" tracks lowest price (best for short)
      const newTrailingStop = currentPrice * (1 + this.config.trailingStopPercent / 100);
      if (position.trailingStop <= 0 || newTrailingStop < position.trailingStop) {
        return {
          action: 'UPDATE',
          reason: `追踪止损下移: $${position.trailingStop.toFixed(2)} -> $${newTrailingStop.toFixed(2)}`,
          newTrailingStop,
        };
      }
    }

    // 追踪止损触发
    if (isLong && position.trailingStop > 0 && currentPrice <= position.trailingStop) {
      return { action: 'CLOSE', reason: `触发追踪止损: $${currentPrice.toFixed(2)} <= $${position.trailingStop.toFixed(2)}` };
    }
    if (!isLong && position.trailingStop > 0 && currentPrice >= position.trailingStop) {
      return { action: 'CLOSE', reason: `触发追踪止损: $${currentPrice.toFixed(2)} >= $${position.trailingStop.toFixed(2)}` };
    }

    return { action: 'HOLD', reason: '' };
  }

  recordTrade(pair: string): void {
    this.lastTradeTime.set(pair, Date.now());
    if (!this.tradeCountPerHour.has(pair)) {
      this.tradeCountPerHour.set(pair, []);
    }
    this.tradeCountPerHour.get(pair)!.push(Date.now());
  }

  updatePeakValue(portfolioValue: number): void {
    if (portfolioValue > this.peakPortfolioValue) {
      this.peakPortfolioValue = portfolioValue;
    }
  }

  getCurrentDrawdown(portfolioValue: number): number {
    if (this.peakPortfolioValue <= 0) return 0;
    return ((this.peakPortfolioValue - portfolioValue) / this.peakPortfolioValue) * 100;
  }

  private getTradesInLastHour(pair: string): number {
    const trades = this.tradeCountPerHour.get(pair) || [];
    const oneHourAgo = Date.now() - 3600000;
    const recentTrades = trades.filter(t => t >= oneHourAgo);
    this.tradeCountPerHour.set(pair, recentTrades);
    return recentTrades.length;
  }

  private getDailyPnlPercent(currentValue: number): number {
    const todayTrades = getTradesToday();
    if (todayTrades.length === 0) return 0;

    let dailyPnl = 0;
    for (const trade of todayTrades) {
      if (trade.side === 'SELL') {
        dailyPnl += trade.valueUSD;
      } else {
        dailyPnl -= trade.valueUSD;
      }
    }
    return currentValue > 0 ? (dailyPnl / currentValue) * 100 : 0;
  }
}
