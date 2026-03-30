import { Candle, TradeSignal } from '../utils/types';

/**
 * 策略基类 - 所有交易策略必须继承此类
 */
export abstract class BaseStrategy {
  abstract name: string;

  /**
   * 分析K线数据并产生交易信号
   * @param candles 历史K线数据（按时间升序）
   * @param pair 交易对名称
   * @param currentPrice 当前价格
   * @returns 交易信号
   */
  abstract analyze(candles: Candle[], pair: string, currentPrice: number): TradeSignal;

  /**
   * 获取策略所需的最小K线数量
   */
  abstract getMinCandlesRequired(): number;

  /**
   * 辅助: 提取收盘价数组
   */
  protected getCloses(candles: Candle[]): number[] {
    return candles.map(c => c.close);
  }

  /**
   * 辅助: 创建信号对象
   */
  protected createSignal(
    signal: 'BUY' | 'SELL' | 'HOLD',
    strength: number,
    pair: string,
    price: number,
    reason: string,
    metadata?: Record<string, any>,
  ): TradeSignal {
    return {
      signal,
      strength: Math.max(0, Math.min(1, strength)),
      strategy: this.name,
      pair,
      price,
      timestamp: Date.now(),
      reason,
      metadata,
    };
  }
}
