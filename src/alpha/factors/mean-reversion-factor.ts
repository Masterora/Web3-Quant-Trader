import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { computeSMA, computeStdDev, clamp } from '../math-utils';

/**
 * Mean reversion factor based on Bollinger %B and Z-score.
 *
 * - Bollinger %B: price position within Bollinger Bands (20-period, 2 stddev)
 * - Z-score: standard deviations from the mean
 * - Mean reversion logic: extreme readings suggest reversion to the mean
 */
export class MeanReversionFactor implements IAlphaFactor {
  readonly name = 'mean_reversion';
  readonly category = FactorCategory.MEAN_REVERSION;

  compute(data: FactorInput): number {
    const { closes, currentPrice } = data;

    if (closes.length < 20) return 0;

    const sma20 = computeSMA(closes, 20);
    const stdDev20 = computeStdDev(closes, 20);

    if (isNaN(sma20) || isNaN(stdDev20) || stdDev20 === 0) return 0;

    // Bollinger Bands
    const upper = sma20 + 2 * stdDev20;
    const lower = sma20 - 2 * stdDev20;
    const bandWidth = upper - lower;

    // %B: (price - lower) / (upper - lower)
    const percentB = bandWidth !== 0 ? (currentPrice - lower) / bandWidth : 0.5;

    // %B component: mean reversion signal
    let percentBComponent: number;
    if (percentB > 0.8) {
      // Overbought → bearish (expect reversion down)
      // Map 0.8-1.2 to -0.5 to -1.0
      percentBComponent = -0.5 - ((percentB - 0.8) / 0.4) * 0.5;
    } else if (percentB < 0.2) {
      // Oversold → bullish (expect reversion up)
      // Map 0.2-(-0.2) to 0.5 to 1.0
      percentBComponent = 0.5 + ((0.2 - percentB) / 0.4) * 0.5;
    } else {
      // Middle zone → neutral
      // Map 0.2-0.8 linearly between small values
      percentBComponent = (0.5 - percentB) * (0.5 / 0.3);
    }
    percentBComponent = clamp(percentBComponent, -1, 1);

    // Z-score component: negative of Z-score (mean reversion = fade extremes)
    const zScore = (currentPrice - sma20) / stdDev20;
    const zComponent = clamp(-zScore / 3, -1, 1);

    const avg = (percentBComponent + zComponent) / 2;
    return clamp(avg, -1, 1);
  }
}
