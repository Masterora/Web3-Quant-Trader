import { getLogger } from '../utils/logger';
import type { Candle, TradeSignal, Trade, Position, PortfolioSnapshot } from '../utils/types';
import type { BaseStrategy } from '../strategies/base-strategy';
import type { RiskManagementConfig } from '../config/schema';
import { getConfig } from '../config';

export interface BacktestConfig {
  startDate: number;
  endDate: number;
  initialCapital: number;
  pairs: string[];
  strategy: string;
  riskManagement?: Partial<RiskManagementConfig>;
  fee?: number; // default 0.3%
}

export interface BacktestResult {
  trades: BacktestTrade[];
  equityCurve: { timestamp: number; value: number }[];
  metrics: BacktestMetrics;
  signals: TradeSignal[];
}

export interface BacktestTrade {
  pair: string;
  side: 'BUY' | 'SELL';
  price: number;
  amount: number;
  valueUSD: number;
  fee: number;
  timestamp: number;
  reason: string;
}

export interface BacktestMetrics {
  totalReturn: number;
  totalReturnPercent: number;
  annualizedReturn: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdown: number;
  maxDrawdownDuration: number; // ms
  winRate: number;
  profitFactor: number;
  avgWin: number;
  avgLoss: number;
  totalTrades: number;
  avgHoldingPeriod: number; // ms
}

/**
 * Backtest engine - replays historical candles through a strategy and simulates trades.
 */
export class BacktestEngine {
  private logger = getLogger();

  async run(
    candles: Map<string, Candle[]>, // pair -> sorted candles
    strategy: BaseStrategy,
    config: BacktestConfig,
  ): Promise<BacktestResult> {
    const fee = config.fee ?? 0.003;
    let cash = config.initialCapital;
    const positions = new Map<string, { entryPrice: number; amount: number; entryTime: number }>();
    const trades: BacktestTrade[] = [];
    const signals: TradeSignal[] = [];
    const equityCurve: { timestamp: number; value: number }[] = [];

    const riskConfig = {
      stopLossPercent: 5,
      takeProfitPercent: 10,
      maxPositionPercent: 30,
      ...(config.riskManagement || {}),
    };

    const minCandles = strategy.getMinCandlesRequired();

    // Build unified timeline
    const allTimestamps = new Set<number>();
    for (const [, pairCandles] of candles) {
      for (const c of pairCandles) allTimestamps.add(c.timestamp);
    }
    const timeline = Array.from(allTimestamps).sort((a, b) => a - b);

    // Build candle index per pair
    const candleIndex = new Map<string, Map<number, number>>();
    for (const [pair, pairCandles] of candles) {
      const idx = new Map<number, number>();
      for (let i = 0; i < pairCandles.length; i++) {
        idx.set(pairCandles[i].timestamp, i);
      }
      candleIndex.set(pair, idx);
    }

    this.logger.info(`Backtest: ${timeline.length} timesteps, ${config.pairs.length} pairs, strategy: ${strategy.name}`);

    for (const ts of timeline) {
      if (ts < config.startDate || ts > config.endDate) continue;

      for (const pair of config.pairs) {
        const pairCandles = candles.get(pair);
        const idx = candleIndex.get(pair);
        if (!pairCandles || !idx) continue;

        const currentIdx = idx.get(ts);
        if (currentIdx === undefined || currentIdx < minCandles) continue;

        const history = pairCandles.slice(Math.max(0, currentIdx - minCandles - 20), currentIdx + 1);
        if (history.length < minCandles) continue;

        const currentPrice = history[history.length - 1].close;
        const signal = await strategy.analyze(history, pair, currentPrice);
        signals.push(signal);

        // Check stop-loss/take-profit for existing position
        const pos = positions.get(pair);
        if (pos) {
          const pnlPct = ((currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
          if (pnlPct <= -riskConfig.stopLossPercent || pnlPct >= riskConfig.takeProfitPercent) {
            // Close position
            const sellValue = pos.amount * currentPrice;
            const sellFee = sellValue * fee;
            cash += sellValue - sellFee;
            trades.push({
              pair, side: 'SELL', price: currentPrice, amount: pos.amount,
              valueUSD: sellValue, fee: sellFee, timestamp: ts,
              reason: pnlPct <= -riskConfig.stopLossPercent ? 'Stop loss' : 'Take profit',
            });
            positions.delete(pair);
          }
        }

        if (signal.signal === 'BUY' && !positions.has(pair) && cash > 0) {
          const portfolioValue = cash + this.getPositionsValue(positions, candles, ts, candleIndex);
          const maxBuy = portfolioValue * (riskConfig.maxPositionPercent / 100);
          const buyValue = Math.min(maxBuy, cash * 0.95) * signal.strength;
          if (buyValue > 10) {
            const buyFee = buyValue * fee;
            const amount = (buyValue - buyFee) / currentPrice;
            cash -= buyValue;
            positions.set(pair, { entryPrice: currentPrice, amount, entryTime: ts });
            trades.push({
              pair, side: 'BUY', price: currentPrice, amount, valueUSD: buyValue,
              fee: buyFee, timestamp: ts, reason: signal.reason,
            });
          }
        } else if (signal.signal === 'SELL' && positions.has(pair)) {
          const pos2 = positions.get(pair)!;
          const sellValue = pos2.amount * currentPrice;
          const sellFee = sellValue * fee;
          cash += sellValue - sellFee;
          trades.push({
            pair, side: 'SELL', price: currentPrice, amount: pos2.amount,
            valueUSD: sellValue, fee: sellFee, timestamp: ts, reason: signal.reason,
          });
          positions.delete(pair);
        }
      }

      // Record equity curve
      const posValue = this.getPositionsValue(positions, candles, ts, candleIndex);
      equityCurve.push({ timestamp: ts, value: cash + posValue });
    }

    // Close remaining positions at last price
    for (const [pair, pos] of positions) {
      const pairCandles = candles.get(pair);
      if (pairCandles && pairCandles.length > 0) {
        const lastPrice = pairCandles[pairCandles.length - 1].close;
        const sellValue = pos.amount * lastPrice;
        cash += sellValue * (1 - fee);
        trades.push({
          pair, side: 'SELL', price: lastPrice, amount: pos.amount,
          valueUSD: sellValue, fee: sellValue * fee, timestamp: timeline[timeline.length - 1],
          reason: 'Backtest end - close all',
        });
      }
    }
    positions.clear();

    const metrics = this.calculateMetrics(equityCurve, trades, config.initialCapital);
    this.logger.info(`Backtest complete: ${trades.length} trades, return: ${metrics.totalReturnPercent.toFixed(2)}%, sharpe: ${metrics.sharpeRatio.toFixed(2)}`);

    return { trades, equityCurve, metrics, signals };
  }

  private getPositionsValue(
    positions: Map<string, { entryPrice: number; amount: number; entryTime: number }>,
    candles: Map<string, Candle[]>,
    ts: number,
    candleIndex: Map<string, Map<number, number>>,
  ): number {
    let total = 0;
    for (const [pair, pos] of positions) {
      const pairCandles = candles.get(pair);
      const idx = candleIndex.get(pair);
      if (!pairCandles || !idx) { total += pos.amount * pos.entryPrice; continue; }
      const ci = idx.get(ts);
      if (ci !== undefined) {
        total += pos.amount * pairCandles[ci].close;
      } else {
        // Find nearest earlier candle
        let price = pos.entryPrice;
        for (let i = pairCandles.length - 1; i >= 0; i--) {
          if (pairCandles[i].timestamp <= ts) { price = pairCandles[i].close; break; }
        }
        total += pos.amount * price;
      }
    }
    return total;
  }

  private calculateMetrics(
    equityCurve: { timestamp: number; value: number }[],
    trades: BacktestTrade[],
    initialCapital: number,
  ): BacktestMetrics {
    const finalValue = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].value : initialCapital;
    const totalReturn = finalValue - initialCapital;
    const totalReturnPercent = (totalReturn / initialCapital) * 100;

    // Duration in years
    const durationMs = equityCurve.length >= 2 ? equityCurve[equityCurve.length - 1].timestamp - equityCurve[0].timestamp : 1;
    const years = Math.max(durationMs / (365.25 * 24 * 60 * 60 * 1000), 1 / 365);
    const annualizedReturn = (Math.pow(finalValue / initialCapital, 1 / years) - 1) * 100;

    // Daily returns for Sharpe/Sortino
    const dailyReturns: number[] = [];
    const dayMs = 24 * 60 * 60 * 1000;
    for (let i = 1; i < equityCurve.length; i++) {
      if (equityCurve[i].timestamp - equityCurve[i - 1].timestamp >= dayMs * 0.8) {
        dailyReturns.push((equityCurve[i].value - equityCurve[i - 1].value) / equityCurve[i - 1].value);
      }
    }

    const avgReturn = dailyReturns.length > 0 ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length : 0;
    const stdDev = dailyReturns.length > 1
      ? Math.sqrt(dailyReturns.reduce((s, r) => s + (r - avgReturn) ** 2, 0) / (dailyReturns.length - 1))
      : 1;
    const downDev = dailyReturns.length > 1
      ? Math.sqrt(dailyReturns.filter(r => r < 0).reduce((s, r) => s + r ** 2, 0) / Math.max(dailyReturns.length - 1, 1))
      : 1;

    const sharpeRatio = stdDev > 0 ? (avgReturn / stdDev) * Math.sqrt(252) : 0;
    const sortinoRatio = downDev > 0 ? (avgReturn / downDev) * Math.sqrt(252) : 0;

    // Max drawdown
    let peak = 0;
    let maxDrawdown = 0;
    let maxDDDuration = 0;
    let ddStart = 0;
    for (const point of equityCurve) {
      if (point.value > peak) {
        peak = point.value;
        ddStart = point.timestamp;
      }
      const dd = (peak - point.value) / peak;
      if (dd > maxDrawdown) {
        maxDrawdown = dd;
        maxDDDuration = point.timestamp - ddStart;
      }
    }

    // Win/loss analysis
    const roundTrips: { pnl: number; duration: number }[] = [];
    const openTrades = new Map<string, BacktestTrade>();
    for (const t of trades) {
      if (t.side === 'BUY') {
        openTrades.set(t.pair, t);
      } else if (t.side === 'SELL') {
        const open = openTrades.get(t.pair);
        if (open) {
          roundTrips.push({
            pnl: (t.price - open.price) * t.amount - t.fee - open.fee,
            duration: t.timestamp - open.timestamp,
          });
          openTrades.delete(t.pair);
        }
      }
    }

    const wins = roundTrips.filter(r => r.pnl > 0);
    const losses = roundTrips.filter(r => r.pnl <= 0);
    const winRate = roundTrips.length > 0 ? wins.length / roundTrips.length : 0;
    const avgWin = wins.length > 0 ? wins.reduce((s, r) => s + r.pnl, 0) / wins.length : 0;
    const avgLoss = losses.length > 0 ? losses.reduce((s, r) => s + Math.abs(r.pnl), 0) / losses.length : 0;
    const grossWin = wins.reduce((s, r) => s + r.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, r) => s + r.pnl, 0));
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
    const avgHolding = roundTrips.length > 0 ? roundTrips.reduce((s, r) => s + r.duration, 0) / roundTrips.length : 0;

    return {
      totalReturn, totalReturnPercent, annualizedReturn,
      sharpeRatio, sortinoRatio,
      maxDrawdown: maxDrawdown * 100, maxDrawdownDuration: maxDDDuration,
      winRate, profitFactor, avgWin, avgLoss,
      totalTrades: trades.length, avgHoldingPeriod: avgHolding,
    };
  }
}
