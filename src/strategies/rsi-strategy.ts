import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal } from '../utils/types';
import { rsi as calcRSI, lastValid, lastNValid } from '../data/indicators';
import { getConfig } from '../config';

/**
 * RSI 策略 (Relative Strength Index)
 *
 * 原理: RSI低于超卖线买入，高于超买线卖出，结合动量变化判断反转
 * 适用场景: 震荡行情，趋势反转
 */
export class RSIStrategy extends BaseStrategy {
  name = 'rsi';
  private period: number;
  private overbought: number;
  private oversold: number;

  constructor() {
    super();
    const cfg = getConfig().strategies.rsi;
    this.period = cfg.period;
    this.overbought = cfg.overbought;
    this.oversold = cfg.oversold;
  }

  getMinCandlesRequired(): number {
    return this.period + 10;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const closes = this.getCloses(candles);
    const rsiValues = calcRSI(closes, this.period);
    const recentRSI = lastNValid(rsiValues, 3);

    if (recentRSI.length < 3) {
      return this.createSignal('HOLD', 0, pair, currentPrice, '数据不足，无法计算RSI');
    }

    const currentRSI = recentRSI[2];
    const prevRSI = recentRSI[1];
    const prevPrevRSI = recentRSI[0];

    // 超卖区域反弹 -> 买入
    if (prevRSI <= this.oversold && currentRSI > this.oversold) {
      const strength = Math.min(1, (this.oversold - prevRSI + 10) / 20);
      return this.createSignal('BUY', strength, pair, currentPrice,
        `RSI超卖反弹: ${prevRSI.toFixed(1)} -> ${currentRSI.toFixed(1)} (超卖线: ${this.oversold})`,
        { rsi: currentRSI, prevRSI, zone: 'oversold_bounce' }
      );
    }

    // 深度超卖 -> 强买入信号
    if (currentRSI < this.oversold - 10) {
      const strength = Math.min(1, (this.oversold - currentRSI) / 30);
      return this.createSignal('BUY', strength * 0.8, pair, currentPrice,
        `RSI深度超卖: ${currentRSI.toFixed(1)} (极度超卖区域)`,
        { rsi: currentRSI, zone: 'deep_oversold' }
      );
    }

    // 超买区域回落 -> 卖出
    if (prevRSI >= this.overbought && currentRSI < this.overbought) {
      const strength = Math.min(1, (prevRSI - this.overbought + 10) / 20);
      return this.createSignal('SELL', strength, pair, currentPrice,
        `RSI超买回落: ${prevRSI.toFixed(1)} -> ${currentRSI.toFixed(1)} (超买线: ${this.overbought})`,
        { rsi: currentRSI, prevRSI, zone: 'overbought_drop' }
      );
    }

    // 深度超买 -> 强卖出信号
    if (currentRSI > this.overbought + 10) {
      const strength = Math.min(1, (currentRSI - this.overbought) / 30);
      return this.createSignal('SELL', strength * 0.8, pair, currentPrice,
        `RSI深度超买: ${currentRSI.toFixed(1)} (极度超买区域)`,
        { rsi: currentRSI, zone: 'deep_overbought' }
      );
    }

    // RSI背离检测
    const divergence = this.detectDivergence(closes, rsiValues);
    if (divergence === 'bullish') {
      return this.createSignal('BUY', 0.6, pair, currentPrice,
        `RSI底背离: 价格创新低但RSI未创新低`,
        { rsi: currentRSI, divergence: 'bullish' }
      );
    }
    if (divergence === 'bearish') {
      return this.createSignal('SELL', 0.6, pair, currentPrice,
        `RSI顶背离: 价格创新高但RSI未创新高`,
        { rsi: currentRSI, divergence: 'bearish' }
      );
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `RSI中性区域: ${currentRSI.toFixed(1)}`,
      { rsi: currentRSI }
    );
  }

  /**
   * 检测RSI背离
   */
  private detectDivergence(closes: number[], rsiValues: number[]): 'bullish' | 'bearish' | null {
    const lookback = 20;
    if (closes.length < lookback) return null;

    const recentCloses = closes.slice(-lookback);
    const recentRSI = rsiValues.slice(-lookback).filter(v => !isNaN(v));
    if (recentRSI.length < lookback / 2) return null;

    const halfLen = Math.floor(recentCloses.length / 2);
    const firstHalfMinPrice = Math.min(...recentCloses.slice(0, halfLen));
    const secondHalfMinPrice = Math.min(...recentCloses.slice(halfLen));
    const firstHalfMinRSI = Math.min(...recentRSI.slice(0, Math.floor(recentRSI.length / 2)));
    const secondHalfMinRSI = Math.min(...recentRSI.slice(Math.floor(recentRSI.length / 2)));

    // 底背离: 价格更低，RSI更高
    if (secondHalfMinPrice < firstHalfMinPrice && secondHalfMinRSI > firstHalfMinRSI) {
      return 'bullish';
    }

    const firstHalfMaxPrice = Math.max(...recentCloses.slice(0, halfLen));
    const secondHalfMaxPrice = Math.max(...recentCloses.slice(halfLen));
    const firstHalfMaxRSI = Math.max(...recentRSI.slice(0, Math.floor(recentRSI.length / 2)));
    const secondHalfMaxRSI = Math.max(...recentRSI.slice(Math.floor(recentRSI.length / 2)));

    // 顶背离: 价格更高，RSI更低
    if (secondHalfMaxPrice > firstHalfMaxPrice && secondHalfMaxRSI < firstHalfMaxRSI) {
      return 'bearish';
    }

    return null;
  }
}
