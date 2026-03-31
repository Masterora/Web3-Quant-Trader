import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal } from '../utils/types';
import { getLogger } from '../utils/logger';
import { sma, atr, lastValid } from '../data/indicators';

/**
 * Cross-chain/cross-exchange arbitrage strategy.
 *
 * Monitors the same token pair across different price feeds and detects
 * price discrepancies. When the spread exceeds estimated costs (fees, gas,
 * slippage), it generates a BUY signal on the cheaper venue.
 *
 * In single-pair mode (when only one feed is available), it falls back to
 * statistical arbitrage: detecting mean-reversion opportunities when price
 * deviates significantly from its moving average.
 */
export class CrossChainArbStrategy extends BaseStrategy {
  name = 'cross_chain_arb';
  private logger = getLogger();

  // External price feeds for cross-venue comparison
  private externalPrices: Map<string, { price: number; venue: string; timestamp: number }[]> = new Map();

  getMinCandlesRequired(): number {
    return 50;
  }

  /**
   * Register an external price for comparison.
   * Call this from the engine when prices arrive from different exchanges.
   */
  addExternalPrice(pair: string, price: number, venue: string): void {
    if (!this.externalPrices.has(pair)) {
      this.externalPrices.set(pair, []);
    }
    const prices = this.externalPrices.get(pair)!;
    prices.push({ price, venue, timestamp: Date.now() });
    // Keep only last 100 entries
    if (prices.length > 100) prices.splice(0, prices.length - 100);
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    try {
      // Check for cross-venue arbitrage opportunities
      const externalPrices = this.externalPrices.get(pair) || [];
      const recentExternal = externalPrices.filter(p => Date.now() - p.timestamp < 60000); // last 60s

      if (recentExternal.length > 0) {
        return this.analyzeCrossVenue(candles, pair, currentPrice, recentExternal);
      }

      // Fallback: statistical arbitrage (mean reversion)
      return this.analyzeStatArb(candles, pair, currentPrice);
    } catch (err) {
      this.logger.error(`CrossChainArb error: ${err}`);
      return this.createSignal('HOLD', 0, pair, currentPrice, 'Analysis error');
    }
  }

  private analyzeCrossVenue(
    candles: Candle[],
    pair: string,
    currentPrice: number,
    externalPrices: { price: number; venue: string; timestamp: number }[],
  ): TradeSignal {
    // Find the best external price
    const bestExternal = externalPrices.reduce((best, p) =>
      Math.abs(p.price - currentPrice) > Math.abs(best.price - currentPrice) ? p : best
    );

    const spread = (bestExternal.price - currentPrice) / currentPrice;
    const spreadPct = Math.abs(spread) * 100;

    // Estimated costs: 0.3% fees on each side + 0.1% slippage + 0.05% gas
    const estimatedCosts = 0.75;

    if (spreadPct > estimatedCosts) {
      const profit = spreadPct - estimatedCosts;
      const strength = Math.min(profit / 2, 1); // scale: 2% profit = max strength

      if (spread > 0) {
        // External is higher -> BUY here, SELL there
        return this.createSignal('BUY', strength, pair, currentPrice,
          `Cross-venue arb: spread ${spreadPct.toFixed(2)}% vs ${bestExternal.venue} ($${bestExternal.price.toFixed(2)})`,
          { venue: bestExternal.venue, spread: spreadPct, estimatedProfit: profit });
      } else {
        // External is lower -> SELL here, BUY there
        return this.createSignal('SELL', strength, pair, currentPrice,
          `Cross-venue arb: spread ${spreadPct.toFixed(2)}% vs ${bestExternal.venue} ($${bestExternal.price.toFixed(2)})`,
          { venue: bestExternal.venue, spread: spreadPct, estimatedProfit: profit });
      }
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `Cross-venue spread ${spreadPct.toFixed(2)}% < cost ${estimatedCosts.toFixed(2)}%`);
  }

  private analyzeStatArb(candles: Candle[], pair: string, currentPrice: number): TradeSignal {
    const closes = this.getCloses(candles);
    const sma20 = sma(closes, 20);
    const sma50 = sma(closes, 50);
    const atrValues = atr(candles, 14);

    const currentSma20 = lastValid(sma20);
    const currentSma50 = lastValid(sma50);
    const currentAtr = lastValid(atrValues);

    if (isNaN(currentSma20) || isNaN(currentSma50) || isNaN(currentAtr) || currentAtr <= 0) {
      return this.createSignal('HOLD', 0, pair, currentPrice, 'Insufficient data for stat arb');
    }

    // Z-score: how many ATRs away from SMA20
    const deviation = (currentPrice - currentSma20) / currentAtr;

    // Mean reversion signal
    if (deviation < -2) {
      // Price is very low relative to mean -> BUY expecting reversion
      const strength = Math.min(Math.abs(deviation) / 4, 1);
      return this.createSignal('BUY', strength, pair, currentPrice,
        `Stat arb: price ${Math.abs(deviation).toFixed(1)} ATRs below SMA20, mean reversion expected`,
        { deviation, sma20: currentSma20, atr: currentAtr });
    }

    if (deviation > 2) {
      // Price is very high relative to mean -> SELL expecting reversion
      const strength = Math.min(deviation / 4, 1);
      return this.createSignal('SELL', strength, pair, currentPrice,
        `Stat arb: price ${deviation.toFixed(1)} ATRs above SMA20, mean reversion expected`,
        { deviation, sma20: currentSma20, atr: currentAtr });
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `Stat arb: deviation ${deviation.toFixed(2)} ATRs, no opportunity`);
  }
}
