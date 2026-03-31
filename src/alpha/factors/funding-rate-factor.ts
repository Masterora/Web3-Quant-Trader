import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { clamp } from '../math-utils';

/**
 * Funding rate factor based on perpetual futures funding rates.
 *
 * - Positive funding > 0.03%: market overleveraged long → bearish
 * - Negative funding < -0.03%: market overleveraged short → bullish
 * - Between -0.01% and 0.01%: neutral
 * - Linear scaling between these points
 */
export class FundingRateFactor implements IAlphaFactor {
  readonly name = 'funding_rate';
  readonly category = FactorCategory.FUNDAMENTAL;

  private getFundingRate?: () => number;

  constructor(getFundingRate?: () => number) {
    this.getFundingRate = getFundingRate;
  }

  compute(_data: FactorInput): number {
    if (!this.getFundingRate) return 0;

    const rate = this.getFundingRate();
    if (isNaN(rate)) return 0;

    // Rate is in percentage terms (e.g., 0.01 means 0.01%)
    // Neutral zone: -0.01% to 0.01%
    if (rate >= -0.01 && rate <= 0.01) return 0;

    if (rate > 0.01) {
      // Positive funding → bearish signal
      // Map 0.01-0.03 to 0 to -0.5, then 0.03+ to -0.5 to -1.0
      if (rate <= 0.03) {
        return clamp(-((rate - 0.01) / 0.02) * 0.5, -0.5, 0);
      } else {
        // Beyond 0.03%: -0.5 to -1.0
        return clamp(-0.5 - ((rate - 0.03) / 0.03) * 0.5, -1, -0.5);
      }
    } else {
      // Negative funding → bullish signal
      // Map -0.01 to -0.03 to 0 to 0.5, then -0.03- to 0.5 to 1.0
      const absRate = Math.abs(rate);
      if (absRate <= 0.03) {
        return clamp(((absRate - 0.01) / 0.02) * 0.5, 0, 0.5);
      } else {
        return clamp(0.5 + ((absRate - 0.03) / 0.03) * 0.5, 0.5, 1);
      }
    }
  }
}
