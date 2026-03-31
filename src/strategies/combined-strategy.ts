import { BaseStrategy } from './base-strategy';
import { MACrossoverStrategy } from './ma-crossover';
import { RSIStrategy } from './rsi-strategy';
import { MACDStrategy } from './macd-strategy';
import { BollingerStrategy } from './bollinger-strategy';
import { Candle, TradeSignal } from '../utils/types';
import { getConfig } from '../config';
import { getLogger } from '../utils/logger';

/**
 * 组合策略 (Combined / Multi-Signal)
 *
 * 原理: 将多个策略的信号按权重综合，减少虚假信号，提高准确率
 * 适用场景: 所有行情
 */
export class CombinedStrategy extends BaseStrategy {
  name = 'combined';
  private strategies: Map<string, { strategy: BaseStrategy; weight: number }> = new Map();
  private threshold: number;
  private logger = getLogger();

  constructor() {
    super();
    const cfg = getConfig().strategies.combined;
    this.threshold = cfg.threshold;

    const strategyMap: Record<string, () => BaseStrategy> = {
      ma_crossover: () => new MACrossoverStrategy(),
      rsi: () => new RSIStrategy(),
      macd: () => new MACDStrategy(),
      bollinger: () => new BollingerStrategy(),
    };

    for (const entry of cfg.strategies) {
      const factory = strategyMap[entry.name];
      if (factory) {
        this.strategies.set(entry.name, {
          strategy: factory(),
          weight: entry.weight,
        });
      }
    }

    this.logger.info(`Combined strategy initialized with ${this.strategies.size} sub-strategies, threshold: ${this.threshold}`);
  }

  getMinCandlesRequired(): number {
    let max = 0;
    for (const { strategy } of this.strategies.values()) {
      max = Math.max(max, strategy.getMinCandlesRequired());
    }
    return max;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const signals: { name: string; signal: TradeSignal; weight: number }[] = [];
    let totalWeight = 0;
    let buyScore = 0;
    let sellScore = 0;

    for (const [name, { strategy, weight }] of this.strategies) {
      try {
        const signal = await strategy.analyze(candles, pair, currentPrice);
        signals.push({ name, signal, weight });
        totalWeight += weight;

        if (signal.signal === 'BUY') {
          buyScore += signal.strength * weight;
        } else if (signal.signal === 'SELL') {
          sellScore += signal.strength * weight;
        }
      } catch (err) {
        this.logger.warn(`Strategy ${name} failed for ${pair}: ${err}`);
      }
    }

    if (totalWeight === 0) {
      return this.createSignal('HOLD', 0, pair, currentPrice, '无可用策略信号');
    }

    // Normalize scores
    const normalizedBuy = buyScore / totalWeight;
    const normalizedSell = sellScore / totalWeight;

    // Build reasons
    const signalDetails = signals.map(s =>
      `${s.name}(${s.weight}): ${s.signal.signal}[${(s.signal.strength * 100).toFixed(0)}%] - ${s.signal.reason}`
    ).join(' | ');

    const metadata = {
      buyScore: normalizedBuy,
      sellScore: normalizedSell,
      threshold: this.threshold,
      subSignals: signals.map(s => ({
        name: s.name,
        signal: s.signal.signal,
        strength: s.signal.strength,
        weight: s.weight,
      })),
    };

    // 综合判断
    if (normalizedBuy >= this.threshold && normalizedBuy > normalizedSell) {
      return this.createSignal('BUY', normalizedBuy, pair, currentPrice,
        `综合买入信号(${(normalizedBuy * 100).toFixed(0)}% >= ${this.threshold * 100}%): ${signalDetails}`,
        metadata
      );
    }

    if (normalizedSell >= this.threshold && normalizedSell > normalizedBuy) {
      return this.createSignal('SELL', normalizedSell, pair, currentPrice,
        `综合卖出信号(${(normalizedSell * 100).toFixed(0)}% >= ${this.threshold * 100}%): ${signalDetails}`,
        metadata
      );
    }

    // 信号不够强
    const dominant = normalizedBuy > normalizedSell ? 'BUY' : 'SELL';
    const dominantScore = Math.max(normalizedBuy, normalizedSell);
    return this.createSignal('HOLD', dominantScore, pair, currentPrice,
      `综合信号未达阈值(${dominant} ${(dominantScore * 100).toFixed(0)}% < ${this.threshold * 100}%): ${signalDetails}`,
      metadata
    );
  }
}
