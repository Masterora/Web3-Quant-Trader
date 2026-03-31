import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal } from '../utils/types';
import { ema, sma, lastValid } from '../data/indicators';
import { getConfig } from '../config';

/**
 * 均线交叉策略 (Moving Average Crossover)
 *
 * 原理: 短期均线上穿长期均线时买入，下穿时卖出
 * 适用场景: 趋势行情
 */
export class MACrossoverStrategy extends BaseStrategy {
  name = 'ma_crossover';
  private shortPeriod: number;
  private longPeriod: number;
  private signalStrength: number;

  constructor() {
    super();
    const cfg = getConfig().strategies.ma_crossover;
    this.shortPeriod = cfg.shortPeriod;
    this.longPeriod = cfg.longPeriod;
    this.signalStrength = cfg.signalStrength;
  }

  getMinCandlesRequired(): number {
    return this.longPeriod + 5;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const closes = this.getCloses(candles);

    // 计算EMA
    const shortEMA = ema(closes, this.shortPeriod);
    const longEMA = ema(closes, this.longPeriod);

    const len = closes.length;
    const currShort = shortEMA[len - 1];
    const currLong = longEMA[len - 1];
    const prevShort = shortEMA[len - 2];
    const prevLong = longEMA[len - 2];

    if (isNaN(currShort) || isNaN(currLong) || isNaN(prevShort) || isNaN(prevLong)) {
      return this.createSignal('HOLD', 0, pair, currentPrice, '数据不足，无法计算均线');
    }

    // 计算均线差值百分比
    const currentDiff = (currShort - currLong) / currLong;
    const prevDiff = (prevShort - prevLong) / prevLong;

    // 金叉: 短均线上穿长均线
    if (prevDiff <= 0 && currentDiff > 0) {
      const strength = Math.min(1, Math.abs(currentDiff) / this.signalStrength);
      return this.createSignal('BUY', strength, pair, currentPrice,
        `MA金叉: EMA${this.shortPeriod}(${currShort.toFixed(2)}) 上穿 EMA${this.longPeriod}(${currLong.toFixed(2)})`,
        { shortEMA: currShort, longEMA: currLong, diff: currentDiff }
      );
    }

    // 死叉: 短均线下穿长均线
    if (prevDiff >= 0 && currentDiff < 0) {
      const strength = Math.min(1, Math.abs(currentDiff) / this.signalStrength);
      return this.createSignal('SELL', strength, pair, currentPrice,
        `MA死叉: EMA${this.shortPeriod}(${currShort.toFixed(2)}) 下穿 EMA${this.longPeriod}(${currLong.toFixed(2)})`,
        { shortEMA: currShort, longEMA: currLong, diff: currentDiff }
      );
    }

    // 趋势延续
    if (currentDiff > this.signalStrength) {
      return this.createSignal('HOLD', 0.3, pair, currentPrice,
        `MA多头趋势延续: 差值 ${(currentDiff * 100).toFixed(2)}%`,
        { trend: 'bullish', diff: currentDiff }
      );
    }

    if (currentDiff < -this.signalStrength) {
      return this.createSignal('HOLD', 0.3, pair, currentPrice,
        `MA空头趋势延续: 差值 ${(currentDiff * 100).toFixed(2)}%`,
        { trend: 'bearish', diff: currentDiff }
      );
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `MA震荡: 差值 ${(currentDiff * 100).toFixed(2)}%`,
      { diff: currentDiff }
    );
  }
}
