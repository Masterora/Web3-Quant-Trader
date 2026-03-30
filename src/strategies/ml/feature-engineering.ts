import { Candle } from '../../utils/types';
import { sma, ema, rsi, macd, bollingerBands, atr, stochastic, obv, adx } from '../../data/indicators';
import { getLogger } from '../../utils/logger';

/**
 * Feature set produced by the feature extraction pipeline.
 * Each row in `features` corresponds to one candle timestep;
 * each column corresponds to a named feature in `featureNames`.
 */
export interface FeatureSet {
  features: number[][];   // [timestep][feature]
  labels?: number[];      // optional: for training data (1 = price went up, -1 = down, 0 = flat)
  featureNames: string[];
}

/** All feature names produced by extractFeatures, in order. */
const FEATURE_NAMES: string[] = [
  'normalized_close',
  'rsi_14',
  'macd_histogram',
  'bb_percentB',
  'bb_bandwidth',
  'volume_sma_ratio',
  'atr_normalized',
  'stochastic_k',
  'adx_value',
  'price_change_1',
  'price_change_5',
  'price_change_15',
  'hour_sin',
  'hour_cos',
  'volatility_5',
];

/**
 * Replace NaN / Infinity with 0 and clamp to [-1, 1].
 */
function sanitize(value: number): number {
  if (!isFinite(value) || isNaN(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

/**
 * Standard-deviation of the last `window` values ending at index `idx`.
 * Returns 0 when there are not enough data points.
 */
function rollingStdDev(data: number[], idx: number, window: number): number {
  if (idx < window - 1) return 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = idx - window + 1; i <= idx; i++) {
    sum += data[i];
    sumSq += data[i] * data[i];
  }
  const mean = sum / window;
  const variance = sumSq / window - mean * mean;
  return variance > 0 ? Math.sqrt(variance) : 0;
}

/**
 * Extract a rich feature set from raw candle data.
 *
 * Every feature is normalized to roughly [-1, 1] or [0, 1].
 * NaN values are replaced with 0 so the output is always usable by
 * downstream models without additional cleaning.
 *
 * @param candles  Historic candles in ascending chronological order.
 * @param generateLabels  When true, produce labels based on next-candle returns.
 * @returns FeatureSet with one row per candle.
 */
export function extractFeatures(candles: Candle[], generateLabels: boolean = false): FeatureSet {
  const logger = getLogger();
  const len = candles.length;

  if (len < 30) {
    logger.warn('extractFeatures: fewer than 30 candles provided; features will be sparse');
  }

  // ---- Pre-compute indicator arrays once ----
  const closes = candles.map(c => c.close);
  const volumes = candles.map(c => c.volume);

  const sma20 = sma(closes, 20);
  const rsi14 = rsi(closes, 14);
  const macdResult = macd(closes, 12, 26, 9);
  const bbResult = bollingerBands(closes, 20, 2);
  const atrValues = atr(candles, 14);
  const stochResult = stochastic(candles, 14, 3);
  const adxResult = adx(candles, 14);
  const volumeSma20 = sma(volumes, 20);

  // Normalizing constant for MACD histogram: use max absolute histogram value
  const absHistValues = macdResult.histogram.filter(v => isFinite(v) && !isNaN(v)).map(Math.abs);
  const maxAbsHist = absHistValues.length > 0 ? Math.max(...absHistValues, 1e-10) : 1;

  // ---- Build feature matrix ----
  const features: number[][] = [];

  for (let i = 0; i < len; i++) {
    const row: number[] = [];

    // 1. normalized_close: (close - SMA20) / SMA20
    const smaVal = sma20[i];
    row.push(sanitize(
      isNaN(smaVal) || smaVal === 0 ? 0 : (closes[i] - smaVal) / smaVal,
    ));

    // 2. rsi_14: scale from [0, 100] to [0, 1]
    row.push(sanitize(isNaN(rsi14[i]) ? 0.5 : rsi14[i] / 100));

    // 3. macd_histogram: normalize by max abs value
    row.push(sanitize(
      isNaN(macdResult.histogram[i]) ? 0 : macdResult.histogram[i] / maxAbsHist,
    ));

    // 4. bb_percentB: already roughly [0, 1], can exceed bounds
    row.push(sanitize(isNaN(bbResult.percentB[i]) ? 0.5 : bbResult.percentB[i] * 2 - 1));

    // 5. bb_bandwidth: typically [0, 0.5], scale to [0, 1]
    row.push(sanitize(isNaN(bbResult.bandwidth[i]) ? 0 : Math.min(bbResult.bandwidth[i] * 2, 1)));

    // 6. volume_sma_ratio: volume / SMA(volume, 20), centered at 1 -> map to [-1, 1]
    const vSma = volumeSma20[i];
    const volRatio = (isNaN(vSma) || vSma === 0) ? 0 : volumes[i] / vSma;
    row.push(sanitize((volRatio - 1) / 2)); // 1x = 0, 3x = 1, 0x = -0.5

    // 7. atr_normalized: ATR / close
    const atrNorm = (isNaN(atrValues[i]) || closes[i] === 0) ? 0 : atrValues[i] / closes[i];
    row.push(sanitize(atrNorm * 10)); // typical ATR/close ~ 0.01-0.05, scale up

    // 8. stochastic_k: [0, 100] -> [0, 1]
    row.push(sanitize(isNaN(stochResult.k[i]) ? 0.5 : stochResult.k[i] / 100));

    // 9. adx_value: [0, 100] -> [0, 1]
    row.push(sanitize(isNaN(adxResult.adx[i]) ? 0 : adxResult.adx[i] / 100));

    // 10. price_change_1: 1-candle return
    const pc1 = i >= 1 ? (closes[i] - closes[i - 1]) / closes[i - 1] : 0;
    row.push(sanitize(pc1 * 10)); // typical 0.1% -> 0.01, scale up

    // 11. price_change_5: 5-candle return
    const pc5 = i >= 5 ? (closes[i] - closes[i - 5]) / closes[i - 5] : 0;
    row.push(sanitize(pc5 * 5));

    // 12. price_change_15: 15-candle return
    const pc15 = i >= 15 ? (closes[i] - closes[i - 15]) / closes[i - 15] : 0;
    row.push(sanitize(pc15 * 3));

    // 13 & 14. cyclical time encoding from candle timestamp
    const date = new Date(candles[i].timestamp);
    const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
    const hourRad = (hour / 24) * 2 * Math.PI;
    row.push(sanitize(Math.sin(hourRad)));
    row.push(sanitize(Math.cos(hourRad)));

    // 15. volatility_5: rolling stddev of last 5 closes, normalized by close
    const stddev5 = rollingStdDev(closes, i, 5);
    const vol5Norm = closes[i] !== 0 ? stddev5 / closes[i] : 0;
    row.push(sanitize(vol5Norm * 20)); // typical 0.005 -> 0.1, scale up

    features.push(row);
  }

  // ---- Optional labels (next-candle direction) ----
  let labels: number[] | undefined;
  if (generateLabels) {
    labels = [];
    for (let i = 0; i < len - 1; i++) {
      const ret = (closes[i + 1] - closes[i]) / closes[i];
      if (ret > 0.001) labels.push(1);       // up
      else if (ret < -0.001) labels.push(-1); // down
      else labels.push(0);                    // flat
    }
    // Last candle has no future -> label 0
    labels.push(0);
  }

  logger.debug(`extractFeatures: produced ${features.length} rows x ${FEATURE_NAMES.length} features`);

  return {
    features,
    labels,
    featureNames: [...FEATURE_NAMES],
  };
}
