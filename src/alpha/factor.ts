/**
 * IAlphaFactor interface and supporting types for the multi-factor alpha framework.
 */

export interface IAlphaFactor {
  readonly name: string;
  readonly category: FactorCategory;
  /** Compute factor value from market data. Returns a value in [-1, +1]. */
  compute(data: FactorInput): number;
}

export enum FactorCategory {
  MOMENTUM = 'MOMENTUM',
  MEAN_REVERSION = 'MEAN_REVERSION',
  VOLATILITY = 'VOLATILITY',
  VOLUME = 'VOLUME',
  FUNDAMENTAL = 'FUNDAMENTAL',
}

export interface FactorInput {
  closes: number[];
  highs: number[];
  lows: number[];
  volumes: number[];
  currentPrice: number;
  timestamp: number;
}

export interface FactorResult {
  name: string;
  category: FactorCategory;
  value: number;      // -1 to +1
  confidence: number;  // 0 to 1
}
