import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { computeATR, clamp } from '../math-utils';

/**
 * Volatility factor based on ATR ratio.
 *
 * - Compares current ATR(14) to the average ATR over a lookback period
 * - High volatility (ratio > 1.5) → risk-off (negative signal)
 * - Low volatility (ratio < 0.7) → breakout potential (positive signal)
 * - Normal volatility → neutral (near zero)
 */
export class VolatilityFactor implements IAlphaFactor {
  readonly name = 'volatility';
  readonly category = FactorCategory.VOLATILITY;

  compute(data: FactorInput): number {
    const { highs, lows, closes } = data;

    const len = Math.min(highs.length, lows.length, closes.length);
    if (len < 29) return 0; // Need enough data for ATR(14) + lookback

    // Compute current ATR(14) using the full dataset
    const currentATR = computeATR(highs, lows, closes, 14);
    if (isNaN(currentATR) || currentATR === 0) return 0;

    // Compute average ATR over an earlier window for comparison
    // Use the first half of data to compute a reference ATR
    const halfLen = Math.floor(len / 2);
    if (halfLen < 15) return 0;

    const refATR = computeATR(
      highs.slice(0, halfLen),
      lows.slice(0, halfLen),
      closes.slice(0, halfLen),
      14,
    );
    if (isNaN(refATR) || refATR === 0) return 0;

    const ratio = currentATR / refATR;

    if (ratio > 1.5) {
      // High volatility → risk-off signal
      // Map 1.5-3.0 to -0.5 to -1.0
      const intensity = clamp((ratio - 1.5) / 1.5, 0, 1);
      return clamp(-0.5 - intensity * 0.5, -1, 1);
    } else if (ratio < 0.7) {
      // Low volatility → breakout potential (mildly positive)
      // Map 0.7-0.0 to 0.3 to 0.5
      const intensity = clamp((0.7 - ratio) / 0.7, 0, 1);
      return clamp(0.3 + intensity * 0.2, 0, 1);
    } else {
      // Normal volatility → near zero
      // Slight linear interpolation between -0.5 and 0.3
      const normalized = (ratio - 0.7) / (1.5 - 0.7); // 0 to 1
      return clamp(0.3 - normalized * 0.8, -0.5, 0.3);
    }
  }
}
