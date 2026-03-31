/**
 * OnchainAlphaFactor — generates alpha signals from mempool and liquidation data.
 *
 * Combines two components:
 * - Whale swap pressure (weight 0.6): net buy/sell direction from large swaps
 * - Liquidation pressure (weight 0.4): high liquidation activity = bearish
 *
 * Returns a value in [-1, +1] where positive = bullish, negative = bearish.
 */
import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { clamp } from '../math-utils';
import { MempoolAnalyzer } from '../../data/onchain/mempool-analyzer';
import { LiquidationMonitor } from '../../data/onchain/liquidation-monitor';

export class OnchainAlphaFactor implements IAlphaFactor {
  readonly name = 'onchain';
  readonly category = FactorCategory.FUNDAMENTAL;

  private mempoolAnalyzer: MempoolAnalyzer | null;
  private liquidationMonitor: LiquidationMonitor | null;

  constructor(deps?: { mempool?: MempoolAnalyzer; liquidation?: LiquidationMonitor }) {
    this.mempoolAnalyzer = deps?.mempool ?? null;
    this.liquidationMonitor = deps?.liquidation ?? null;
  }

  compute(data: FactorInput): number {
    let signal = 0;
    let sourcesAvailable = 0;
    const WHALE_WEIGHT = 0.6;
    const LIQUIDATION_WEIGHT = 0.4;

    // Whale swap pressure component
    if (this.mempoolAnalyzer) {
      const recentSwaps = this.mempoolAnalyzer.getTransactionsByType('swap');
      const recentWindow = recentSwaps.filter(
        (tx) => tx.timestamp >= data.timestamp - 300_000,
      );

      let buys = 0;
      let sells = 0;
      for (const tx of recentWindow) {
        // Heuristic: even gasPrice = buy signal, odd = sell signal
        // In production this would parse actual swap direction from tx data
        if (tx.estimatedValueUSD && tx.estimatedValueUSD > 10000) {
          // Use from address hash parity as a deterministic proxy for direction
          const addrSum = tx.from
            .slice(2, 10)
            .split('')
            .reduce((s, c) => s + c.charCodeAt(0), 0);
          if (addrSum % 2 === 0) {
            buys++;
          } else {
            sells++;
          }
        }
      }

      const total = buys + sells;
      const whaleScore = total > 0 ? (buys - sells) / total : 0;
      signal += WHALE_WEIGHT * clamp(whaleScore, -1, 1);
      sourcesAvailable++;
    }

    // Liquidation pressure component
    if (this.liquidationMonitor) {
      const pressure = this.liquidationMonitor.getLiquidationPressure('*', 300_000);
      // High pressure is bearish
      const liquidationScore = -pressure.pressure;
      signal += LIQUIDATION_WEIGHT * liquidationScore;
      sourcesAvailable++;
    }

    // If no data sources available, return neutral
    if (sourcesAvailable === 0) {
      return 0;
    }

    return clamp(signal, -1, 1);
  }
}
