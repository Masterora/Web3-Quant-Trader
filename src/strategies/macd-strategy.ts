import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal } from '../utils/types';
import { macd as calcMACD, lastNValid } from '../data/indicators';
import { getConfig } from '../config';

/**
 * MACD 策略 (Moving Average Convergence Divergence)
 *
 * 原理: MACD线和信号线交叉，结合柱状图动量判断趋势
 * 适用场景: 趋势跟踪，动量交易
 */
export class MACDStrategy extends BaseStrategy {
  name = 'macd';
  private fastPeriod: number;
  private slowPeriod: number;
  private signalPeriod: number;

  constructor() {
    super();
    const cfg = getConfig().strategies.macd;
    this.fastPeriod = cfg.fastPeriod;
    this.slowPeriod = cfg.slowPeriod;
    this.signalPeriod = cfg.signalPeriod;
  }

  getMinCandlesRequired(): number {
    return this.slowPeriod + this.signalPeriod + 5;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const closes = this.getCloses(candles);
    const result = calcMACD(closes, this.fastPeriod, this.slowPeriod, this.signalPeriod);

    const recentMACD = lastNValid(result.macd, 3);
    const recentSignal = lastNValid(result.signal, 3);
    const recentHist = lastNValid(result.histogram, 4);

    if (recentMACD.length < 3 || recentSignal.length < 3 || recentHist.length < 4) {
      return this.createSignal('HOLD', 0, pair, currentPrice, '数据不足，无法计算MACD');
    }

    const currMACD = recentMACD[2];
    const prevMACD = recentMACD[1];
    const currSignal = recentSignal[2];
    const prevSignal = recentSignal[1];
    const currHist = recentHist[3];
    const prevHist = recentHist[2];
    const prevPrevHist = recentHist[1];

    // MACD金叉: MACD线上穿信号线
    if (prevMACD <= prevSignal && currMACD > currSignal) {
      const strength = Math.min(1, Math.abs(currMACD - currSignal) / Math.abs(currentPrice * 0.001));
      const zeroConfirm = currMACD > 0 ? ' (零轴上方，强势金叉)' : ' (零轴下方)';
      return this.createSignal('BUY', Math.min(1, strength + (currMACD > 0 ? 0.2 : 0)), pair, currentPrice,
        `MACD金叉${zeroConfirm}: MACD=${currMACD.toFixed(4)}, Signal=${currSignal.toFixed(4)}`,
        { macd: currMACD, signal: currSignal, histogram: currHist, crossType: 'golden' }
      );
    }

    // MACD死叉: MACD线下穿信号线
    if (prevMACD >= prevSignal && currMACD < currSignal) {
      const strength = Math.min(1, Math.abs(currMACD - currSignal) / Math.abs(currentPrice * 0.001));
      const zeroConfirm = currMACD < 0 ? ' (零轴下方，强势死叉)' : ' (零轴上方)';
      return this.createSignal('SELL', Math.min(1, strength + (currMACD < 0 ? 0.2 : 0)), pair, currentPrice,
        `MACD死叉${zeroConfirm}: MACD=${currMACD.toFixed(4)}, Signal=${currSignal.toFixed(4)}`,
        { macd: currMACD, signal: currSignal, histogram: currHist, crossType: 'death' }
      );
    }

    // 柱状图动量变化
    // 柱状图由负转正(或加速增大) -> 看多
    if (prevPrevHist < prevHist && prevHist < currHist && currHist > 0) {
      return this.createSignal('BUY', 0.4, pair, currentPrice,
        `MACD柱状图动量加速上升: ${currHist.toFixed(4)}`,
        { macd: currMACD, histogram: currHist, momentum: 'accelerating_up' }
      );
    }

    // 柱状图由正转负(或加速减小) -> 看空
    if (prevPrevHist > prevHist && prevHist > currHist && currHist < 0) {
      return this.createSignal('SELL', 0.4, pair, currentPrice,
        `MACD柱状图动量加速下降: ${currHist.toFixed(4)}`,
        { macd: currMACD, histogram: currHist, momentum: 'accelerating_down' }
      );
    }

    // 零轴交叉
    if (prevMACD < 0 && currMACD > 0) {
      return this.createSignal('BUY', 0.5, pair, currentPrice,
        `MACD突破零轴: ${prevMACD.toFixed(4)} -> ${currMACD.toFixed(4)}`,
        { macd: currMACD, crossType: 'zero_cross_up' }
      );
    }

    if (prevMACD > 0 && currMACD < 0) {
      return this.createSignal('SELL', 0.5, pair, currentPrice,
        `MACD跌破零轴: ${prevMACD.toFixed(4)} -> ${currMACD.toFixed(4)}`,
        { macd: currMACD, crossType: 'zero_cross_down' }
      );
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `MACD中性: MACD=${currMACD.toFixed(4)}, Hist=${currHist.toFixed(4)}`,
      { macd: currMACD, signal: currSignal, histogram: currHist }
    );
  }
}
