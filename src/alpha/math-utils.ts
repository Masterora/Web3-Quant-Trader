/**
 * Shared math utility functions for alpha factor calculations.
 * These are lightweight inline implementations to avoid heavy dependencies.
 */

/**
 * Compute Simple Moving Average of the last `period` values.
 * Returns NaN if not enough data.
 */
export function computeSMA(values: number[], period: number): number {
  if (values.length < period) return NaN;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    sum += values[i];
  }
  return sum / period;
}

/**
 * Compute full SMA array (returns NaN for indices before period-1).
 */
export function computeSMAArray(values: number[], period: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      result.push(NaN);
      continue;
    }
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += values[j];
    }
    result.push(sum / period);
  }
  return result;
}

/**
 * Compute Exponential Moving Average array.
 */
export function computeEMA(values: number[], period: number): number[] {
  const result: number[] = [];
  if (values.length < period) {
    return new Array(values.length).fill(NaN);
  }

  const multiplier = 2 / (period + 1);

  // First EMA value = SMA of first `period` values
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
    result.push(NaN);
  }
  result[period - 1] = sum / period;

  for (let i = period; i < values.length; i++) {
    const prev = result[i - 1];
    result.push((values[i] - prev) * multiplier + prev);
  }
  return result;
}

/**
 * Compute the latest RSI value using standard Wilder smoothing.
 * Returns NaN if not enough data.
 */
export function computeRSI(closes: number[], period: number = 14): number {
  if (closes.length < period + 1) return NaN;

  const gains: number[] = [];
  const losses: number[] = [];

  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    gains.push(change > 0 ? change : 0);
    losses.push(change < 0 ? Math.abs(change) : 0);
  }

  // Initial average
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 0; i < period; i++) {
    avgGain += gains[i];
    avgLoss += losses[i];
  }
  avgGain /= period;
  avgLoss /= period;

  // Smoothed to the end
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
  }

  if (avgLoss === 0) {
    // No losses: if also no gains (flat data), RSI is neutral (50).
    // If there are gains but no losses, RSI is 100 (fully overbought).
    return avgGain === 0 ? 50 : 100;
  }
  const rs = avgGain / avgLoss;
  return 100 - (100 / (1 + rs));
}

/**
 * Compute standard deviation of the last `period` values.
 * Returns NaN if not enough data.
 */
export function computeStdDev(values: number[], period: number): number {
  if (values.length < period) return NaN;
  const mean = computeSMA(values, period);
  if (isNaN(mean)) return NaN;

  let sumSq = 0;
  for (let i = values.length - period; i < values.length; i++) {
    sumSq += (values[i] - mean) ** 2;
  }
  return Math.sqrt(sumSq / period);
}

/**
 * Compute the latest ATR value from highs, lows, closes arrays.
 * Returns NaN if not enough data.
 */
export function computeATR(
  highs: number[],
  lows: number[],
  closes: number[],
  period: number = 14,
): number {
  const len = Math.min(highs.length, lows.length, closes.length);
  if (len < period + 1) return NaN;

  // True ranges
  const trueRanges: number[] = [highs[0] - lows[0]];
  for (let i = 1; i < len; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    );
    trueRanges.push(tr);
  }

  if (trueRanges.length < period) return NaN;

  // First ATR = simple average
  let atrVal = 0;
  for (let i = 0; i < period; i++) {
    atrVal += trueRanges[i];
  }
  atrVal /= period;

  // Smooth to end
  for (let i = period; i < trueRanges.length; i++) {
    atrVal = (atrVal * (period - 1) + trueRanges[i]) / period;
  }

  return atrVal;
}

/**
 * Clamp a value to the range [min, max].
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
