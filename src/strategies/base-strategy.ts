import { Candle, TradeSignal } from '../utils/types';

/**
 * Context for multi-timeframe analysis.
 * Provides candle data across multiple timeframes for a single pair.
 */
export interface AnalysisContext {
  pair: string;
  currentPrice: number;
  candles: Map<string, Candle[]>;  // timeframe -> candles
  primaryTimeframe: string;
}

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
   * @returns 交易信号 (Promise)
   */
  abstract analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal>;

  /**
   * 获取策略所需的最小K线数量
   */
  abstract getMinCandlesRequired(): number;

  /**
   * Lifecycle hook: called once when the strategy is initialized by the engine.
   * Override to perform async setup (e.g., load model weights, warm caches).
   */
  async initialize(): Promise<void> {}

  /**
   * Lifecycle hook: called when the engine shuts down.
   * Override to clean up resources (e.g., close connections, flush buffers).
   */
  async dispose(): Promise<void> {}

  /**
   * Return the list of timeframes this strategy requires for multi-timeframe analysis.
   * Return undefined (default) if the strategy only uses a single timeframe.
   */
  getRequiredTimeframes(): string[] | undefined { return undefined; }

  /**
   * Multi-timeframe analysis entry point.
   * Default implementation delegates to single-timeframe analyze() using the primary timeframe candles.
   * Override to implement custom multi-timeframe logic.
   */
  async analyzeMultiTimeframe(context: AnalysisContext): Promise<TradeSignal> {
    // Default: delegate to single-timeframe analyze with primary timeframe candles
    const primaryCandles = context.candles.get(context.primaryTimeframe) || [];
    return this.analyze(primaryCandles, context.pair, context.currentPrice);
  }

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
