import { BaseStrategy } from './base-strategy';
import type { TradeSignal, Candle } from '../utils/types';

export interface FundingRateArbConfig {
  fundingThreshold?: number;     // default 0.03 (0.03%)
  minSpread?: number;            // default 0.1 (0.1%)
  maxPositionUSD?: number;       // default 10000
  rebalanceIntervalMs?: number;  // default 28800000 (8 hours)
}

/**
 * Funding Rate Arbitrage Strategy
 *
 * Exploits funding rate differentials between perpetual futures and spot markets.
 * Positive funding (longs pay shorts) -> buy spot, short futures.
 * Negative funding (shorts pay longs) -> sell spot, long futures.
 */
export class FundingRateArbStrategy extends BaseStrategy {
  name = 'funding_rate_arb';

  private config: Required<FundingRateArbConfig>;
  private currentFundingRate: number = 0;
  private lastRebalanceTime: number = 0;

  constructor(config?: FundingRateArbConfig) {
    super();
    this.config = {
      fundingThreshold: config?.fundingThreshold ?? 0.03,
      minSpread: config?.minSpread ?? 0.1,
      maxPositionUSD: config?.maxPositionUSD ?? 10000,
      rebalanceIntervalMs: config?.rebalanceIntervalMs ?? 28800000,
    };
  }

  /** Allow external updates of funding rate (e.g. from WebSocket feed) */
  setFundingRate(rate: number): void {
    this.currentFundingRate = rate;
  }

  getFundingRate(): number {
    return this.currentFundingRate;
  }

  getMinCandlesRequired(): number {
    return 20;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    const fundingRate = this.currentFundingRate;

    // Need enough candles for basic analysis
    if (candles.length < 20) {
      return this.createSignal('HOLD', 0, pair, currentPrice, 'Insufficient data');
    }

    // Check if funding rate exceeds threshold
    if (Math.abs(fundingRate) < this.config.fundingThreshold) {
      return this.createSignal('HOLD', 0, pair, currentPrice,
        `Funding rate ${fundingRate.toFixed(4)}% below threshold`);
    }

    // Positive funding: longs pay shorts -> short futures, long spot
    // This means we want to BUY spot (to delta hedge our short futures)
    if (fundingRate > this.config.fundingThreshold) {
      const strength = Math.min(fundingRate / 0.1, 1); // Scale strength
      return this.createSignal('BUY', strength, pair, currentPrice,
        `Positive funding ${fundingRate.toFixed(4)}%: buy spot, short futures`);
    }

    // Negative funding: shorts pay longs -> long futures, short spot
    // This means we want to SELL spot
    if (fundingRate < -this.config.fundingThreshold) {
      const strength = Math.min(Math.abs(fundingRate) / 0.1, 1);
      return this.createSignal('SELL', strength, pair, currentPrice,
        `Negative funding ${fundingRate.toFixed(4)}%: sell spot, long futures`);
    }

    return this.createSignal('HOLD', 0, pair, currentPrice, 'No clear funding opportunity');
  }
}
