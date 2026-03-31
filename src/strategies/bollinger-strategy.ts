import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal } from '../utils/types';
import { bollingerBands, lastNValid } from '../data/indicators';
import { getConfig } from '../config';

/**
 * 布林带策略 (Bollinger Bands)
 *
 * 原理: 价格触碰下轨买入，触碰上轨卖出，结合带宽和%B分析
 * 适用场景: 震荡和突破行情
 */
export class BollingerStrategy extends BaseStrategy {
  name = 'bollinger';
  private period: number;
  private stdDev: number;

  constructor() {
    super();
    const cfg = getConfig().strategies.bollinger;
    this.period = cfg.period;
    this.stdDev = cfg.stdDev;
  }

  getMinCandlesRequired(): number {
    return this.period + 10;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const closes = this.getCloses(candles);
    const bb = bollingerBands(closes, this.period, this.stdDev);

    const len = closes.length;
    const upper = bb.upper[len - 1];
    const middle = bb.middle[len - 1];
    const lower = bb.lower[len - 1];
    const percentB = bb.percentB[len - 1];
    const bandwidth = bb.bandwidth[len - 1];

    const prevUpper = bb.upper[len - 2];
    const prevLower = bb.lower[len - 2];
    const prevPercentB = bb.percentB[len - 2];
    const prevBandwidth = bb.bandwidth[len - 2];

    if (isNaN(upper) || isNaN(lower) || isNaN(percentB)) {
      return this.createSignal('HOLD', 0, pair, currentPrice, '数据不足，无法计算布林带');
    }

    // --- 布林带挤压检测 (Squeeze) ---
    const avgBandwidth = this.getAverageBandwidth(bb.bandwidth);
    const isSqueeze = bandwidth < avgBandwidth * 0.5;

    // 价格突破下轨 -> 超卖买入
    if (percentB < 0) {
      const strength = Math.min(1, Math.abs(percentB) * 1.5);
      return this.createSignal('BUY', strength, pair, currentPrice,
        `布林带下轨突破: 价格($${currentPrice.toFixed(2)}) < 下轨($${lower.toFixed(2)}), %B=${(percentB * 100).toFixed(1)}%`,
        { upper, middle, lower, percentB, bandwidth, zone: 'below_lower' }
      );
    }

    // 价格从下方回到下轨上方 -> 反弹买入
    if (prevPercentB !== undefined && !isNaN(prevPercentB) && prevPercentB < 0.05 && percentB > 0.05 && percentB < 0.3) {
      const strength = 0.7;
      return this.createSignal('BUY', strength, pair, currentPrice,
        `布林带下轨反弹: %B从 ${(prevPercentB * 100).toFixed(1)}% 回升至 ${(percentB * 100).toFixed(1)}%`,
        { upper, middle, lower, percentB, bandwidth, zone: 'lower_bounce' }
      );
    }

    // 价格突破上轨 -> 超买卖出
    if (percentB > 1) {
      const strength = Math.min(1, (percentB - 1) * 1.5);
      return this.createSignal('SELL', strength, pair, currentPrice,
        `布林带上轨突破: 价格($${currentPrice.toFixed(2)}) > 上轨($${upper.toFixed(2)}), %B=${(percentB * 100).toFixed(1)}%`,
        { upper, middle, lower, percentB, bandwidth, zone: 'above_upper' }
      );
    }

    // 价格从上方回到上轨下方 -> 回落卖出
    if (prevPercentB !== undefined && !isNaN(prevPercentB) && prevPercentB > 0.95 && percentB < 0.95 && percentB > 0.7) {
      const strength = 0.7;
      return this.createSignal('SELL', strength, pair, currentPrice,
        `布林带上轨回落: %B从 ${(prevPercentB * 100).toFixed(1)}% 降至 ${(percentB * 100).toFixed(1)}%`,
        { upper, middle, lower, percentB, bandwidth, zone: 'upper_fallback' }
      );
    }

    // 布林带挤压后的突破
    if (isSqueeze) {
      if (percentB > 0.8) {
        return this.createSignal('BUY', 0.65, pair, currentPrice,
          `布林带挤压向上突破: 带宽收窄至 ${(bandwidth * 100).toFixed(2)}%, 价格偏向上轨`,
          { upper, middle, lower, percentB, bandwidth, squeeze: true, direction: 'up' }
        );
      }
      if (percentB < 0.2) {
        return this.createSignal('SELL', 0.65, pair, currentPrice,
          `布林带挤压向下突破: 带宽收窄至 ${(bandwidth * 100).toFixed(2)}%, 价格偏向下轨`,
          { upper, middle, lower, percentB, bandwidth, squeeze: true, direction: 'down' }
        );
      }
      return this.createSignal('HOLD', 0, pair, currentPrice,
        `布林带挤压中: 带宽 ${(bandwidth * 100).toFixed(2)}%, 等待突破方向`,
        { upper, middle, lower, percentB, bandwidth, squeeze: true }
      );
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `布林带中性: %B=${(percentB * 100).toFixed(1)}%, 带宽=${(bandwidth * 100).toFixed(2)}%`,
      { upper, middle, lower, percentB, bandwidth }
    );
  }

  private getAverageBandwidth(bandwidthArr: number[]): number {
    const valid = bandwidthArr.filter(v => !isNaN(v));
    if (valid.length === 0) return 0;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }
}
