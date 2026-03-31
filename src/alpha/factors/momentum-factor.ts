import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { computeRSI, computeEMA, clamp } from '../math-utils';

/**
 * Momentum factor based on RSI and MACD.
 *
 * - RSI component: maps RSI(14) from 0-100 to -1 to +1
 * - MACD component: normalizes MACD histogram, clamped to [-1, +1]
 * - Returns the average of both components, clamped to [-1, 1].
 */
export class MomentumFactor implements IAlphaFactor {
  readonly name = 'momentum';
  readonly category = FactorCategory.MOMENTUM;

  compute(data: FactorInput): number {
    const { closes } = data;

    // Need at least 26 + 9 = 35 data points for MACD (slow EMA 26 + signal 9)
    // and 15 for RSI(14). We require a minimum of 35.
    if (closes.length < 15) return 0;

    // RSI component
    const rsiValue = computeRSI(closes, 14);
    const rsiComponent = isNaN(rsiValue) ? 0 : (rsiValue - 50) / 50;

    // MACD component
    const macdComponent = this.computeMACDComponent(closes);

    const avg = (rsiComponent + macdComponent) / 2;
    return clamp(avg, -1, 1);
  }

  private computeMACDComponent(closes: number[]): number {
    if (closes.length < 26) return 0;

    const fastEMA = computeEMA(closes, 12);
    const slowEMA = computeEMA(closes, 26);

    // MACD line = fast - slow
    const macdLine: number[] = [];
    for (let i = 0; i < closes.length; i++) {
      if (isNaN(fastEMA[i]) || isNaN(slowEMA[i])) {
        macdLine.push(NaN);
      } else {
        macdLine.push(fastEMA[i] - slowEMA[i]);
      }
    }

    // Get valid MACD values for signal line
    const validMacd = macdLine.filter(v => !isNaN(v));
    if (validMacd.length < 9) return 0;

    const signalEMA = computeEMA(validMacd, 9);
    const lastSignal = signalEMA[signalEMA.length - 1];
    const lastMacd = validMacd[validMacd.length - 1];

    if (isNaN(lastSignal) || isNaN(lastMacd)) return 0;

    const histogram = lastMacd - lastSignal;

    // Normalize histogram relative to price magnitude
    // Use average closing price as a normalizer
    const avgPrice = closes.reduce((a, b) => a + b, 0) / closes.length;
    if (avgPrice === 0) return 0;

    // Histogram as percentage of price, then scale
    const normalizedHist = (histogram / avgPrice) * 100;

    // Map to [-1, 1] range: +-2% of price maps to +-1
    return clamp(normalizedHist / 2, -1, 1);
  }
}
