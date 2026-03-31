import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Candle } from '../utils/types';

// Mock logger to avoid Winston initialization
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import { FundingRateArbStrategy } from '../strategies/funding-rate-arb';

/** Helper: create a simple candle */
function makeCandle(close: number, timestamp?: number): Candle {
  return {
    timestamp: timestamp ?? Date.now(),
    open: close * 0.99,
    high: close * 1.01,
    low: close * 0.98,
    close,
    volume: 1000,
  };
}

describe('FundingRateArbStrategy', () => {
  let strategy: FundingRateArbStrategy;
  const pair = 'BTC/USDT';
  const price = 60000;

  // 20 candles — just enough for analysis
  const candles20 = Array.from({ length: 20 }, (_, i) => makeCandle(60000 + i * 10));
  // 30 candles — more than enough
  const candles30 = Array.from({ length: 30 }, (_, i) => makeCandle(60000 + i * 10));
  // Only 10 candles — insufficient
  const candles10 = Array.from({ length: 10 }, (_, i) => makeCandle(60000 + i * 10));

  beforeEach(() => {
    strategy = new FundingRateArbStrategy();
  });

  describe('constructor and config defaults', () => {
    it('uses default config values when none provided', () => {
      expect(strategy.name).toBe('funding_rate_arb');
      expect(strategy.getFundingRate()).toBe(0);
    });

    it('accepts custom config', () => {
      const custom = new FundingRateArbStrategy({
        fundingThreshold: 0.05,
        minSpread: 0.2,
        maxPositionUSD: 5000,
        rebalanceIntervalMs: 3600000,
      });
      expect(custom.name).toBe('funding_rate_arb');
    });
  });

  describe('setFundingRate / getFundingRate', () => {
    it('setFundingRate updates the internal rate', () => {
      expect(strategy.getFundingRate()).toBe(0);
      strategy.setFundingRate(0.05);
      expect(strategy.getFundingRate()).toBe(0.05);
    });

    it('can set negative funding rate', () => {
      strategy.setFundingRate(-0.08);
      expect(strategy.getFundingRate()).toBe(-0.08);
    });
  });

  describe('getMinCandlesRequired', () => {
    it('returns 20', () => {
      expect(strategy.getMinCandlesRequired()).toBe(20);
    });
  });

  describe('analyze — insufficient data', () => {
    it('returns HOLD when candles < 20', async () => {
      strategy.setFundingRate(0.1); // even with high funding rate
      const signal = await strategy.analyze(candles10, pair, price);

      expect(signal.signal).toBe('HOLD');
      expect(signal.strength).toBe(0);
      expect(signal.reason).toBe('Insufficient data');
      expect(signal.strategy).toBe('funding_rate_arb');
      expect(signal.pair).toBe(pair);
    });

    it('returns HOLD with empty candles array', async () => {
      strategy.setFundingRate(0.1);
      const signal = await strategy.analyze([], pair, price);
      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toBe('Insufficient data');
    });

    it('returns HOLD with 19 candles (just under threshold)', async () => {
      strategy.setFundingRate(0.1);
      const candles19 = Array.from({ length: 19 }, (_, i) => makeCandle(60000 + i));
      const signal = await strategy.analyze(candles19, pair, price);
      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toBe('Insufficient data');
    });
  });

  describe('analyze — funding rate below threshold', () => {
    it('returns HOLD when funding rate is 0', async () => {
      strategy.setFundingRate(0);
      const signal = await strategy.analyze(candles20, pair, price);

      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toContain('below threshold');
    });

    it('returns HOLD when funding rate is just under threshold', async () => {
      strategy.setFundingRate(0.02); // below default 0.03
      const signal = await strategy.analyze(candles30, pair, price);

      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toContain('below threshold');
    });

    it('returns HOLD when negative funding rate is within threshold', async () => {
      strategy.setFundingRate(-0.01);
      const signal = await strategy.analyze(candles20, pair, price);

      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toContain('below threshold');
    });
  });

  describe('analyze — positive funding (BUY)', () => {
    it('returns BUY on positive funding above threshold', async () => {
      strategy.setFundingRate(0.05);
      const signal = await strategy.analyze(candles30, pair, price);

      expect(signal.signal).toBe('BUY');
      expect(signal.strength).toBeGreaterThan(0);
      expect(signal.reason).toContain('Positive funding');
      expect(signal.reason).toContain('buy spot, short futures');
      expect(signal.pair).toBe(pair);
      expect(signal.price).toBe(price);
      expect(signal.strategy).toBe('funding_rate_arb');
    });

    it('returns BUY at exactly threshold', async () => {
      // fundingRate = 0.03 + epsilon to be above threshold
      strategy.setFundingRate(0.031);
      const signal = await strategy.analyze(candles20, pair, price);

      expect(signal.signal).toBe('BUY');
      expect(signal.reason).toContain('Positive funding');
    });
  });

  describe('analyze — negative funding (SELL)', () => {
    it('returns SELL on negative funding below -threshold', async () => {
      strategy.setFundingRate(-0.05);
      const signal = await strategy.analyze(candles30, pair, price);

      expect(signal.signal).toBe('SELL');
      expect(signal.strength).toBeGreaterThan(0);
      expect(signal.reason).toContain('Negative funding');
      expect(signal.reason).toContain('sell spot, long futures');
    });

    it('returns SELL at exactly -threshold', async () => {
      strategy.setFundingRate(-0.031);
      const signal = await strategy.analyze(candles20, pair, price);

      expect(signal.signal).toBe('SELL');
      expect(signal.reason).toContain('Negative funding');
    });
  });

  describe('strength scaling', () => {
    it('strength scales with funding rate magnitude (positive)', async () => {
      // Small funding rate
      strategy.setFundingRate(0.04);
      const signal1 = await strategy.analyze(candles30, pair, price);

      // Large funding rate
      strategy.setFundingRate(0.08);
      const signal2 = await strategy.analyze(candles30, pair, price);

      expect(signal2.strength).toBeGreaterThan(signal1.strength);
    });

    it('strength scales with funding rate magnitude (negative)', async () => {
      strategy.setFundingRate(-0.04);
      const signal1 = await strategy.analyze(candles30, pair, price);

      strategy.setFundingRate(-0.08);
      const signal2 = await strategy.analyze(candles30, pair, price);

      expect(signal2.strength).toBeGreaterThan(signal1.strength);
    });

    it('strength is capped at 1 for very high funding rates', async () => {
      strategy.setFundingRate(0.5); // 0.5 / 0.1 = 5, capped at 1
      const signal = await strategy.analyze(candles30, pair, price);

      expect(signal.signal).toBe('BUY');
      expect(signal.strength).toBe(1);
    });

    it('strength is capped at 1 for very negative funding rates', async () => {
      strategy.setFundingRate(-0.5);
      const signal = await strategy.analyze(candles30, pair, price);

      expect(signal.signal).toBe('SELL');
      expect(signal.strength).toBe(1);
    });

    it('strength = rate/0.1 for moderate rates', async () => {
      strategy.setFundingRate(0.05);
      const signal = await strategy.analyze(candles30, pair, price);

      // min(0.05/0.1, 1) = 0.5, but createSignal clamps to [0,1]
      expect(signal.strength).toBeCloseTo(0.5, 5);
    });
  });

  describe('signal metadata', () => {
    it('includes correct timestamp', async () => {
      strategy.setFundingRate(0.05);
      const before = Date.now();
      const signal = await strategy.analyze(candles30, pair, price);
      const after = Date.now();

      expect(signal.timestamp).toBeGreaterThanOrEqual(before);
      expect(signal.timestamp).toBeLessThanOrEqual(after);
    });
  });

  describe('custom threshold config', () => {
    it('uses custom fundingThreshold', async () => {
      const custom = new FundingRateArbStrategy({ fundingThreshold: 0.1 });
      custom.setFundingRate(0.05); // below custom threshold of 0.1

      const signal = await custom.analyze(candles30, pair, price);
      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toContain('below threshold');
    });

    it('custom threshold triggers BUY when exceeded', async () => {
      const custom = new FundingRateArbStrategy({ fundingThreshold: 0.01 });
      custom.setFundingRate(0.02); // above custom 0.01 threshold

      const signal = await custom.analyze(candles30, pair, price);
      expect(signal.signal).toBe('BUY');
    });
  });
});
