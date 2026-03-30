import { Candle } from '../utils/types';

/**
 * 技术指标计算库 - 纯计算，不依赖外部库
 */

// ---- Simple Moving Average (SMA) ----
export function sma(data: number[], period: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) {
      result.push(NaN);
      continue;
    }
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += data[j];
    }
    result.push(sum / period);
  }
  return result;
}

// ---- Exponential Moving Average (EMA) ----
export function ema(data: number[], period: number): number[] {
  const result: number[] = [];
  const multiplier = 2 / (period + 1);

  // Start with SMA for the first value
  let sum = 0;
  for (let i = 0; i < period && i < data.length; i++) {
    sum += data[i];
    result.push(NaN);
  }
  if (data.length < period) return result;

  result[period - 1] = sum / period;

  for (let i = period; i < data.length; i++) {
    const prev = result[i - 1];
    result.push((data[i] - prev) * multiplier + prev);
  }
  return result;
}

// ---- RSI (Relative Strength Index) ----
export function rsi(data: number[], period: number = 14): number[] {
  const result: number[] = new Array(data.length).fill(NaN);
  if (data.length < period + 1) return result;

  const gains: number[] = [];
  const losses: number[] = [];

  for (let i = 1; i < data.length; i++) {
    const change = data[i] - data[i - 1];
    gains.push(change > 0 ? change : 0);
    losses.push(change < 0 ? Math.abs(change) : 0);
  }

  // First average
  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    avgGain += gains[i];
    avgLoss += losses[i];
  }
  avgGain /= period;
  avgLoss /= period;

  if (avgLoss === 0) {
    result[period] = 100;
  } else {
    const rs = avgGain / avgLoss;
    result[period] = 100 - (100 / (1 + rs));
  }

  // Subsequent values using smoothed method
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;

    if (avgLoss === 0) {
      result[i + 1] = 100;
    } else {
      const rs = avgGain / avgLoss;
      result[i + 1] = 100 - (100 / (1 + rs));
    }
  }

  return result;
}

// ---- MACD ----
export interface MACDResult {
  macd: number[];
  signal: number[];
  histogram: number[];
}

export function macd(data: number[], fastPeriod: number = 12, slowPeriod: number = 26, signalPeriod: number = 9): MACDResult {
  const fastEMA = ema(data, fastPeriod);
  const slowEMA = ema(data, slowPeriod);

  const macdLine: number[] = [];
  for (let i = 0; i < data.length; i++) {
    if (isNaN(fastEMA[i]) || isNaN(slowEMA[i])) {
      macdLine.push(NaN);
    } else {
      macdLine.push(fastEMA[i] - slowEMA[i]);
    }
  }

  // Signal line (EMA of MACD)
  const validMacd = macdLine.filter(v => !isNaN(v));
  const signalEMA = ema(validMacd, signalPeriod);

  const signalLine: number[] = new Array(data.length).fill(NaN);
  const histogram: number[] = new Array(data.length).fill(NaN);

  let validIdx = 0;
  for (let i = 0; i < data.length; i++) {
    if (!isNaN(macdLine[i])) {
      if (validIdx < signalEMA.length && !isNaN(signalEMA[validIdx])) {
        signalLine[i] = signalEMA[validIdx];
        histogram[i] = macdLine[i] - signalEMA[validIdx];
      }
      validIdx++;
    }
  }

  return { macd: macdLine, signal: signalLine, histogram };
}

// ---- Bollinger Bands ----
export interface BollingerResult {
  upper: number[];
  middle: number[];
  lower: number[];
  bandwidth: number[];
  percentB: number[];
}

export function bollingerBands(data: number[], period: number = 20, stdDevMultiplier: number = 2): BollingerResult {
  const middle = sma(data, period);
  const upper: number[] = [];
  const lower: number[] = [];
  const bandwidth: number[] = [];
  const percentB: number[] = [];

  for (let i = 0; i < data.length; i++) {
    if (isNaN(middle[i])) {
      upper.push(NaN);
      lower.push(NaN);
      bandwidth.push(NaN);
      percentB.push(NaN);
      continue;
    }

    // Calculate standard deviation
    let sumSq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sumSq += Math.pow(data[j] - middle[i], 2);
    }
    const stdDev = Math.sqrt(sumSq / period);

    const u = middle[i] + stdDevMultiplier * stdDev;
    const l = middle[i] - stdDevMultiplier * stdDev;
    upper.push(u);
    lower.push(l);
    bandwidth.push((u - l) / middle[i]);
    percentB.push(u !== l ? (data[i] - l) / (u - l) : 0.5);
  }

  return { upper, middle, lower, bandwidth, percentB };
}

// ---- ATR (Average True Range) ----
export function atr(candles: Candle[], period: number = 14): number[] {
  const result: number[] = new Array(candles.length).fill(NaN);
  if (candles.length < 2) return result;

  const trueRanges: number[] = [candles[0].high - candles[0].low]; // first TR
  for (let i = 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    trueRanges.push(tr);
  }

  // First ATR is simple average
  if (trueRanges.length >= period) {
    let sum = 0;
    for (let i = 0; i < period; i++) {
      sum += trueRanges[i];
    }
    result[period - 1] = sum / period;

    // Subsequent values
    for (let i = period; i < trueRanges.length; i++) {
      result[i] = (result[i - 1] * (period - 1) + trueRanges[i]) / period;
    }
  }

  return result;
}

// ---- Stochastic Oscillator ----
export interface StochasticResult {
  k: number[];
  d: number[];
}

export function stochastic(candles: Candle[], kPeriod: number = 14, dPeriod: number = 3): StochasticResult {
  const k: number[] = new Array(candles.length).fill(NaN);

  for (let i = kPeriod - 1; i < candles.length; i++) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      highestHigh = Math.max(highestHigh, candles[j].high);
      lowestLow = Math.min(lowestLow, candles[j].low);
    }
    const range = highestHigh - lowestLow;
    k[i] = range !== 0 ? ((candles[i].close - lowestLow) / range) * 100 : 50;
  }

  const validK = k.filter(v => !isNaN(v));
  const dValues = sma(validK, dPeriod);
  const d: number[] = new Array(candles.length).fill(NaN);

  let validIdx = 0;
  for (let i = 0; i < candles.length; i++) {
    if (!isNaN(k[i])) {
      if (validIdx < dValues.length) {
        d[i] = dValues[validIdx];
      }
      validIdx++;
    }
  }

  return { k, d };
}

// ---- Volume Weighted Average Price (VWAP) ----
export function vwap(candles: Candle[]): number[] {
  const result: number[] = [];
  let cumulativeTPV = 0;
  let cumulativeVolume = 0;

  for (const c of candles) {
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumulativeTPV += typicalPrice * c.volume;
    cumulativeVolume += c.volume;
    result.push(cumulativeVolume !== 0 ? cumulativeTPV / cumulativeVolume : typicalPrice);
  }
  return result;
}

// ---- On-Balance Volume (OBV) ----
export function obv(candles: Candle[]): number[] {
  const result: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].close > candles[i - 1].close) {
      result.push(result[i - 1] + candles[i].volume);
    } else if (candles[i].close < candles[i - 1].close) {
      result.push(result[i - 1] - candles[i].volume);
    } else {
      result.push(result[i - 1]);
    }
  }
  return result;
}

// ---- Williams %R ----
export function williamsR(candles: Candle[], period: number = 14): number[] {
  const result: number[] = new Array(candles.length).fill(NaN);

  for (let i = period - 1; i < candles.length; i++) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      highestHigh = Math.max(highestHigh, candles[j].high);
      lowestLow = Math.min(lowestLow, candles[j].low);
    }
    const range = highestHigh - lowestLow;
    result[i] = range !== 0 ? ((highestHigh - candles[i].close) / range) * -100 : -50;
  }
  return result;
}

// ---- ADX (Average Directional Index) ----
export interface ADXResult {
  adx: number[];
  plusDI: number[];
  minusDI: number[];
}

export function adx(candles: Candle[], period: number = 14): ADXResult {
  const len = candles.length;
  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const tr: number[] = [];
  const adxArr: number[] = new Array(len).fill(NaN);
  const plusDI: number[] = new Array(len).fill(NaN);
  const minusDI: number[] = new Array(len).fill(NaN);

  for (let i = 1; i < len; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    ));
  }

  if (tr.length < period) return { adx: adxArr, plusDI, minusDI };

  // Smoothed values
  let smoothPlusDM = 0, smoothMinusDM = 0, smoothTR = 0;
  for (let i = 0; i < period; i++) {
    smoothPlusDM += plusDM[i];
    smoothMinusDM += minusDM[i];
    smoothTR += tr[i];
  }

  const dx: number[] = [];

  for (let i = period - 1; i < tr.length; i++) {
    if (i > period - 1) {
      smoothPlusDM = smoothPlusDM - smoothPlusDM / period + plusDM[i];
      smoothMinusDM = smoothMinusDM - smoothMinusDM / period + minusDM[i];
      smoothTR = smoothTR - smoothTR / period + tr[i];
    }

    const pdi = smoothTR !== 0 ? (smoothPlusDM / smoothTR) * 100 : 0;
    const mdi = smoothTR !== 0 ? (smoothMinusDM / smoothTR) * 100 : 0;
    plusDI[i + 1] = pdi;
    minusDI[i + 1] = mdi;

    const diSum = pdi + mdi;
    dx.push(diSum !== 0 ? (Math.abs(pdi - mdi) / diSum) * 100 : 0);
  }

  // ADX
  if (dx.length >= period) {
    let adxSum = 0;
    for (let i = 0; i < period; i++) {
      adxSum += dx[i];
    }
    let adxVal = adxSum / period;
    adxArr[2 * period - 1] = adxVal;

    for (let i = period; i < dx.length; i++) {
      adxVal = (adxVal * (period - 1) + dx[i]) / period;
      adxArr[i + period] = adxVal;
    }
  }

  return { adx: adxArr, plusDI, minusDI };
}

// ---- Helper: 获取最新有效值 ----
export function lastValid(arr: number[]): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (!isNaN(arr[i])) return arr[i];
  }
  return NaN;
}

export function lastNValid(arr: number[], n: number): number[] {
  const result: number[] = [];
  for (let i = arr.length - 1; i >= 0 && result.length < n; i--) {
    if (!isNaN(arr[i])) result.unshift(arr[i]);
  }
  return result;
}
