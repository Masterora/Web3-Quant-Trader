import { BaseStrategy } from './base-strategy';
import type { TradeSignal, Candle } from '../utils/types';

export interface LPConfig {
  rangeMultiplier?: number;     // default 2.0 (range = ATR * multiplier)
  rebalanceThreshold?: number;  // default 0.8 (80% of range = rebalance)
  minLiquidityUSD?: number;     // default 1000
  harvestThreshold?: number;    // default 50 (harvest fees when > $50 accrued)
  atrPeriod?: number;           // default 14
}

export interface LPPosition {
  pair: string;
  lowerPrice: number;
  upperPrice: number;
  currentPrice: number;
  liquidity: number;
  feesAccruedUSD: number;
  impermanentLossPercent: number;
  entryPrice: number;
  tickLower: number;
  tickUpper: number;
}

export class LPMarketMakingStrategy extends BaseStrategy {
  name = 'lp_market_making';
  private config: Required<LPConfig>;
  private positions: Map<string, LPPosition> = new Map();

  constructor(config?: LPConfig) {
    super();
    this.config = {
      rangeMultiplier: config?.rangeMultiplier ?? 2.0,
      rebalanceThreshold: config?.rebalanceThreshold ?? 0.8,
      minLiquidityUSD: config?.minLiquidityUSD ?? 1000,
      harvestThreshold: config?.harvestThreshold ?? 50,
      atrPeriod: config?.atrPeriod ?? 14,
    };
  }

  getMinCandlesRequired(): number {
    return this.config.atrPeriod + 1;
  }

  /**
   * Calculate the Average True Range (ATR) over candles.
   * Uses: max(high-low, |high-prevClose|, |low-prevClose|) averaged over the period.
   */
  private calculateATR(candles: Candle[]): number {
    const period = this.config.atrPeriod;
    if (candles.length < period + 1) {
      // Not enough candles; fall back to simple high-low range of the last candle
      const last = candles[candles.length - 1];
      return last.high - last.low;
    }

    let sum = 0;
    const startIdx = candles.length - period;
    for (let i = startIdx; i < candles.length; i++) {
      const c = candles[i];
      const prevClose = candles[i - 1].close;
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose),
      );
      sum += tr;
    }

    return sum / period;
  }

  /**
   * Calculate optimal price range using ATR.
   */
  calculateRange(candles: Candle[], currentPrice: number): { lower: number; upper: number } {
    const atr = this.calculateATR(candles);
    const halfRange = (atr * this.config.rangeMultiplier) / 2;
    return {
      lower: currentPrice - halfRange,
      upper: currentPrice + halfRange,
    };
  }

  /**
   * Check if position needs rebalancing (price near edge of range).
   */
  needsRebalance(position: LPPosition): boolean {
    const rangeWidth = position.upperPrice - position.lowerPrice;
    const threshold = rangeWidth * this.config.rebalanceThreshold / 2;
    const midPrice = (position.upperPrice + position.lowerPrice) / 2;
    const distanceFromCenter = Math.abs(position.currentPrice - midPrice);
    return distanceFromCenter >= threshold;
  }

  /**
   * Calculate impermanent loss.
   * IL formula: 2 * sqrt(priceRatio) / (1 + priceRatio) - 1
   * Returns a positive percentage representing the loss.
   */
  calculateImpermanentLoss(entryPrice: number, currentPrice: number): number {
    if (entryPrice <= 0) return 0;
    const priceRatio = currentPrice / entryPrice;
    const il = 2 * Math.sqrt(priceRatio) / (1 + priceRatio) - 1;
    return Math.abs(il) * 100; // return as positive percentage
  }

  /**
   * Set or update a tracked LP position.
   */
  setPosition(pair: string, position: Omit<LPPosition, 'pair'>): void {
    this.positions.set(pair, { pair, ...position });
  }

  /**
   * Get all tracked positions.
   */
  getPositions(): LPPosition[] {
    return Array.from(this.positions.values());
  }

  /**
   * Remove a tracked position.
   */
  removePosition(pair: string): boolean {
    return this.positions.delete(pair);
  }

  /**
   * Main analysis: produce a trade signal based on LP position state.
   */
  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const position = this.positions.get(pair);

    if (!position) {
      // No position — calculate range and signal to open one
      const range = this.calculateRange(candles, currentPrice);
      return this.createSignal('BUY', 0.7, pair, currentPrice, 'Open new LP position', {
        action: 'open_lp',
        lower: range.lower,
        upper: range.upper,
      });
    }

    // Update current price on the tracked position
    position.currentPrice = currentPrice;

    // Check if needs rebalancing
    if (this.needsRebalance(position)) {
      const range = this.calculateRange(candles, currentPrice);
      return this.createSignal('BUY', 0.6, pair, currentPrice, 'Rebalance LP position — price near range edge', {
        action: 'rebalance_lp',
        lower: range.lower,
        upper: range.upper,
      });
    }

    // Check if fees should be harvested
    if (position.feesAccruedUSD > this.config.harvestThreshold) {
      return this.createSignal('BUY', 0.4, pair, currentPrice, `Harvest LP fees ($${position.feesAccruedUSD.toFixed(2)} accrued)`, {
        action: 'harvest_fees',
      });
    }

    // Position is healthy — hold
    return this.createSignal('HOLD', 0, pair, currentPrice, 'LP position healthy — no action needed');
  }
}
