import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { clamp } from '../math-utils';

/**
 * Volume factor based on OBV slope and VWAP deviation.
 *
 * - OBV slope: direction of On-Balance Volume over last 10 periods
 * - VWAP deviation: price relative to Volume-Weighted Average Price
 * - Combines price-volume confirmation/divergence with value assessment
 */
export class VolumeFactor implements IAlphaFactor {
  readonly name = 'volume';
  readonly category = FactorCategory.VOLUME;

  compute(data: FactorInput): number {
    const { closes, highs, lows, volumes, currentPrice } = data;

    const len = Math.min(closes.length, highs.length, lows.length, volumes.length);
    if (len < 10) return 0;

    // Compute OBV
    const obv: number[] = [0];
    for (let i = 1; i < len; i++) {
      if (closes[i] > closes[i - 1]) {
        obv.push(obv[i - 1] + volumes[i]);
      } else if (closes[i] < closes[i - 1]) {
        obv.push(obv[i - 1] - volumes[i]);
      } else {
        obv.push(obv[i - 1]);
      }
    }

    // OBV slope over last 10 periods (simple linear regression slope sign)
    const recentOBV = obv.slice(-10);
    const obvSlope = this.linearRegressionSlope(recentOBV);

    // Price slope over last 10 periods
    const recentCloses = closes.slice(-10);
    const priceSlope = this.linearRegressionSlope(recentCloses);

    // OBV component: confirmation vs divergence
    let obvComponent: number;
    if (obvSlope > 0 && priceSlope > 0) {
      // OBV rising + price rising = bullish confirmation
      obvComponent = 0.5;
    } else if (obvSlope < 0 && priceSlope > 0) {
      // OBV falling + price rising = bearish divergence
      obvComponent = -0.5;
    } else if (obvSlope > 0 && priceSlope < 0) {
      // OBV rising + price falling = bullish divergence
      obvComponent = 0.5;
    } else if (obvSlope < 0 && priceSlope < 0) {
      // OBV falling + price falling = bearish confirmation
      obvComponent = -0.5;
    } else {
      obvComponent = 0;
    }

    // VWAP calculation
    let cumulativeTPV = 0;
    let cumulativeVolume = 0;
    for (let i = 0; i < len; i++) {
      const typicalPrice = (highs[i] + lows[i] + closes[i]) / 3;
      cumulativeTPV += typicalPrice * volumes[i];
      cumulativeVolume += volumes[i];
    }

    let vwapComponent = 0;
    if (cumulativeVolume > 0) {
      const vwapValue = cumulativeTPV / cumulativeVolume;
      if (vwapValue > 0) {
        const deviation = ((currentPrice - vwapValue) / vwapValue) * 100;
        // Below VWAP → bullish (buying below fair value), above → bearish
        if (deviation < 0) {
          vwapComponent = clamp(Math.abs(deviation) * 0.3, 0, 0.3);
        } else {
          vwapComponent = clamp(-deviation * 0.3, -0.3, 0);
        }
      }
    }

    const avg = (obvComponent + vwapComponent) / 2;
    return clamp(avg, -1, 1);
  }

  /**
   * Simple linear regression slope for a series of values.
   * Returns the slope sign and magnitude.
   */
  private linearRegressionSlope(values: number[]): number {
    const n = values.length;
    if (n < 2) return 0;

    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;

    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumXX += i * i;
    }

    const denom = n * sumXX - sumX * sumX;
    if (denom === 0) return 0;

    return (n * sumXY - sumX * sumY) / denom;
  }
}
