import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  SlippageEstimator,
  SlippageEngineConfig,
  SlippageEstimate,
  FillRecord,
} from '../dex/slippage-engine';

describe('SlippageEstimator', () => {
  let estimator: SlippageEstimator;

  beforeEach(() => {
    estimator = new SlippageEstimator();
  });

  // ===================== getConfig =====================

  describe('getConfig', () => {
    it('should return full config with defaults', () => {
      const config = estimator.getConfig();
      expect(config.defaultSlippageTolerance).toBe(0.5);
      expect(config.maxSlippageTolerance).toBe(3.0);
      expect(config.historyWindowSize).toBe(100);
      expect(config.adaptiveEnabled).toBe(true);
    });

    it('should merge partial config with defaults', () => {
      const custom = new SlippageEstimator({ defaultSlippageTolerance: 1.0, adaptiveEnabled: false });
      const config = custom.getConfig();
      expect(config.defaultSlippageTolerance).toBe(1.0);
      expect(config.adaptiveEnabled).toBe(false);
      expect(config.maxSlippageTolerance).toBe(3.0);       // default
      expect(config.historyWindowSize).toBe(100);           // default
    });
  });

  // ===================== estimateSlippage =====================

  describe('estimateSlippage', () => {
    it('should return zeros for zero amount', () => {
      const result = estimator.estimateSlippage({
        amount: 0,
        liquidity: 1_000_000,
        currentPrice: 2000,
      });
      expect(result.expectedSlippagePercent).toBe(0);
      expect(result.priceImpactPercent).toBe(0);
      expect(result.minimumOutput).toBe(0);
      expect(result.confidence).toBe(0);
    });

    it('should return zeros for zero liquidity', () => {
      const result = estimator.estimateSlippage({
        amount: 1000,
        liquidity: 0,
        currentPrice: 2000,
      });
      expect(result.expectedSlippagePercent).toBe(0);
      expect(result.priceImpactPercent).toBe(0);
      expect(result.confidence).toBe(0);
    });

    it('should return zeros for negative liquidity', () => {
      const result = estimator.estimateSlippage({
        amount: 1000,
        liquidity: -500,
        currentPrice: 2000,
      });
      expect(result.expectedSlippagePercent).toBe(0);
      expect(result.priceImpactPercent).toBe(0);
    });

    it('should have low impact for small trade relative to pool', () => {
      // amount=100, liquidity=10_000_000 -> ratio = 0.00001
      // impact = 1 * sqrt(0.00001) * 100 = 0.316%
      const result = estimator.estimateSlippage({
        amount: 100,
        liquidity: 10_000_000,
        currentPrice: 2000,
      });
      expect(result.priceImpactPercent).toBeLessThan(1);
      expect(result.expectedSlippagePercent).toBeLessThan(1);
      expect(result.confidence).toBeGreaterThan(0.99);
    });

    it('should have high impact for large trade relative to pool', () => {
      // amount=500_000, liquidity=1_000_000 -> ratio=0.5
      // impact = 1 * sqrt(0.5) * 100 = 70.7%
      const result = estimator.estimateSlippage({
        amount: 500_000,
        liquidity: 1_000_000,
        currentPrice: 2000,
      });
      expect(result.priceImpactPercent).toBeGreaterThan(50);
      expect(result.expectedSlippagePercent).toBeGreaterThan(50);
    });

    it('should scale impact with sqrt of ratio', () => {
      const small = estimator.estimateSlippage({
        amount: 100,
        liquidity: 1_000_000,
        currentPrice: 1,
      });
      const large = estimator.estimateSlippage({
        amount: 400,
        liquidity: 1_000_000,
        currentPrice: 1,
      });
      // Doubling the ratio should increase impact by sqrt(4)/sqrt(1) = 2x (for impact part)
      // 400/1M vs 100/1M -> ratio*4, sqrt(4*ratio) = 2*sqrt(ratio)
      const impactRatio = large.priceImpactPercent / small.priceImpactPercent;
      expect(impactRatio).toBeCloseTo(2.0, 1);
    });

    it('should include base spread of 0.05%', () => {
      const result = estimator.estimateSlippage({
        amount: 100,
        liquidity: 10_000_000,
        currentPrice: 1,
      });
      // expectedSlippage should be priceImpact + 0.05
      expect(result.expectedSlippagePercent).toBeCloseTo(result.priceImpactPercent + 0.05, 10);
    });

    it('should decrease confidence with trade size', () => {
      const small = estimator.estimateSlippage({
        amount: 1000,
        liquidity: 1_000_000,
        currentPrice: 1,
      });
      const big = estimator.estimateSlippage({
        amount: 50_000,
        liquidity: 1_000_000,
        currentPrice: 1,
      });
      expect(small.confidence).toBeGreaterThan(big.confidence);
    });

    it('should clamp confidence between 0 and 1', () => {
      // Very large trade: ratio > 0.1 -> confidence = max(0, 1 - ratio*10)
      const huge = estimator.estimateSlippage({
        amount: 500_000,
        liquidity: 1_000_000,
        currentPrice: 1,
      });
      expect(huge.confidence).toBeGreaterThanOrEqual(0);
      expect(huge.confidence).toBeLessThanOrEqual(1);
    });

    it('should calculate minimumOutput correctly', () => {
      const result = estimator.estimateSlippage({
        amount: 1000,
        liquidity: 10_000_000,
        currentPrice: 2000,
      });
      const expectedOutput = 1000 * 2000;
      const expectedMin = expectedOutput * (1 - result.expectedSlippagePercent / 100);
      expect(result.minimumOutput).toBeCloseTo(expectedMin, 5);
    });

    it('should apply custom impact coefficient', () => {
      const k1 = estimator.estimateSlippage({
        amount: 1000,
        liquidity: 1_000_000,
        currentPrice: 1,
        impactCoefficient: 1.0,
      });
      const k2 = estimator.estimateSlippage({
        amount: 1000,
        liquidity: 1_000_000,
        currentPrice: 1,
        impactCoefficient: 2.0,
      });
      // k=2 should double the impact
      expect(k2.priceImpactPercent).toBeCloseTo(k1.priceImpactPercent * 2, 5);
    });
  });

  // ===================== recordFill =====================

  describe('recordFill', () => {
    it('should store fill and make pair trackable', () => {
      estimator.recordFill({
        pair: 'WETH/USDC',
        expectedPrice: 2000,
        actualPrice: 1990,
        amount: 1,
        timestamp: Date.now(),
      });
      expect(estimator.getTrackedPairs()).toContain('WETH/USDC');
    });

    it('should trim fills to window size', () => {
      const small = new SlippageEstimator({ historyWindowSize: 3 });
      for (let i = 0; i < 5; i++) {
        small.recordFill({
          pair: 'WETH/USDC',
          expectedPrice: 2000,
          actualPrice: 2000 - i,
          amount: 1,
          timestamp: Date.now() + i,
        });
      }
      const history = small.getHistoricalSlippage('WETH/USDC');
      expect(history.count).toBe(3);
    });

    it('should store fills for different pairs independently', () => {
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 });
      estimator.recordFill({ pair: 'WBTC/USDC', expectedPrice: 60000, actualPrice: 59900, amount: 1, timestamp: 2 });
      expect(estimator.getTrackedPairs()).toHaveLength(2);
      expect(estimator.getHistoricalSlippage('WETH/USDC').count).toBe(1);
      expect(estimator.getHistoricalSlippage('WBTC/USDC').count).toBe(1);
    });
  });

  // ===================== getHistoricalSlippage =====================

  describe('getHistoricalSlippage', () => {
    it('should return zeros for unknown pair', () => {
      const result = estimator.getHistoricalSlippage('UNKNOWN/PAIR');
      expect(result.mean).toBe(0);
      expect(result.stdDev).toBe(0);
      expect(result.count).toBe(0);
    });

    it('should calculate correct mean slippage', () => {
      // Fill 1: |1990 - 2000| / 2000 * 100 = 0.5%
      // Fill 2: |1980 - 2000| / 2000 * 100 = 1.0%
      // Mean = 0.75%
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 });
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1980, amount: 1, timestamp: 2 });

      const result = estimator.getHistoricalSlippage('WETH/USDC');
      expect(result.count).toBe(2);
      expect(result.mean).toBeCloseTo(0.75, 5);
    });

    it('should calculate correct stdDev', () => {
      // 3 fills with slippages: 0.5%, 1.0%, 1.5%
      // mean = 1.0%
      // variance (sample) = ((0.5-1)^2 + (1-1)^2 + (1.5-1)^2) / 2 = (0.25 + 0 + 0.25) / 2 = 0.25
      // stdDev = 0.5
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 }); // 0.5%
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1980, amount: 1, timestamp: 2 }); // 1.0%
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1970, amount: 1, timestamp: 3 }); // 1.5%

      const result = estimator.getHistoricalSlippage('WETH/USDC');
      expect(result.mean).toBeCloseTo(1.0, 5);
      expect(result.stdDev).toBeCloseTo(0.5, 5);
    });

    it('should return 0 stdDev for single fill', () => {
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 });
      const result = estimator.getHistoricalSlippage('WETH/USDC');
      expect(result.stdDev).toBe(0);
      expect(result.count).toBe(1);
    });

    it('should handle expectedPrice of 0 gracefully', () => {
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 0, actualPrice: 1990, amount: 1, timestamp: 1 });
      const result = estimator.getHistoricalSlippage('WETH/USDC');
      expect(result.mean).toBe(0); // slippage computed as 0 for expectedPrice=0
      expect(result.count).toBe(1);
    });
  });

  // ===================== getAdaptiveTolerance =====================

  describe('getAdaptiveTolerance', () => {
    it('should return default when adaptive is disabled', () => {
      const noAdaptive = new SlippageEstimator({ adaptiveEnabled: false, defaultSlippageTolerance: 0.5 });
      // Add enough fills
      for (let i = 0; i < 10; i++) {
        noAdaptive.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: i });
      }
      expect(noAdaptive.getAdaptiveTolerance('WETH/USDC')).toBe(0.5);
    });

    it('should return default when insufficient data (< 5 fills)', () => {
      for (let i = 0; i < 4; i++) {
        estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: i });
      }
      expect(estimator.getAdaptiveTolerance('WETH/USDC')).toBe(0.5);
    });

    it('should return default for unknown pair', () => {
      expect(estimator.getAdaptiveTolerance('UNKNOWN')).toBe(0.5);
    });

    it('should return mean + 2*stdDev when enough data exists', () => {
      // 5 fills with consistent slippage of 0.5%
      // mean = 0.5%, stdDev ~ 0 -> adaptive = 0.5%
      for (let i = 0; i < 5; i++) {
        estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: i });
      }
      const hist = estimator.getHistoricalSlippage('WETH/USDC');
      const expected = hist.mean + 2 * hist.stdDev;
      const tolerance = estimator.getAdaptiveTolerance('WETH/USDC');

      // Since stdDev is 0 (same slippage each time), adaptive = 0.5
      // Clamped to max(0.5*0.5, min(3.0, 0.5)) = max(0.25, 0.5) = 0.5
      expect(tolerance).toBeCloseTo(0.5, 5);
    });

    it('should clamp to max tolerance', () => {
      const est = new SlippageEstimator({ maxSlippageTolerance: 2.0 });
      // Create fills with high variance to push adaptive above max
      const fills = [
        { expectedPrice: 100, actualPrice: 90 },  // 10%
        { expectedPrice: 100, actualPrice: 85 },  // 15%
        { expectedPrice: 100, actualPrice: 80 },  // 20%
        { expectedPrice: 100, actualPrice: 88 },  // 12%
        { expectedPrice: 100, actualPrice: 82 },  // 18%
      ];
      for (let i = 0; i < fills.length; i++) {
        est.recordFill({
          pair: 'HIGH/SLIP',
          expectedPrice: fills[i].expectedPrice,
          actualPrice: fills[i].actualPrice,
          amount: 1,
          timestamp: i,
        });
      }
      const tolerance = est.getAdaptiveTolerance('HIGH/SLIP');
      expect(tolerance).toBe(2.0); // clamped to max
    });

    it('should clamp to minimum (half of default) when slippage is very low', () => {
      const est = new SlippageEstimator({ defaultSlippageTolerance: 1.0 });
      // 5 fills with near-zero slippage
      for (let i = 0; i < 5; i++) {
        est.recordFill({
          pair: 'LOW/SLIP',
          expectedPrice: 2000,
          actualPrice: 2000, // 0% slippage
          amount: 1,
          timestamp: i,
        });
      }
      const tolerance = est.getAdaptiveTolerance('LOW/SLIP');
      // adaptive = 0 + 0 = 0; clamped to max(1.0*0.5, min(3.0, 0)) = max(0.5, 0) = 0.5
      expect(tolerance).toBe(0.5);
    });
  });

  // ===================== analyzeExecution =====================

  describe('analyzeExecution', () => {
    it('should show high accuracy when estimate matches actual', () => {
      const estimate: SlippageEstimate = {
        expectedSlippagePercent: 0.5,
        minimumOutput: 995,
        priceImpactPercent: 0.45,
        confidence: 0.9,
      };
      const result = estimator.analyzeExecution({
        pair: 'WETH/USDC',
        preTradeEstimate: estimate,
        actualPrice: 1990,
        expectedPrice: 2000, // actual slippage = 0.5%
      });
      expect(result.estimateAccuracy).toBeCloseTo(1.0, 1);
      expect(result.actualSlippagePercent).toBeCloseTo(0.5, 5);
    });

    it('should set overEstimated flag when estimate > actual', () => {
      const estimate: SlippageEstimate = {
        expectedSlippagePercent: 2.0,
        minimumOutput: 980,
        priceImpactPercent: 1.95,
        confidence: 0.5,
      };
      const result = estimator.analyzeExecution({
        pair: 'WETH/USDC',
        preTradeEstimate: estimate,
        actualPrice: 1990,
        expectedPrice: 2000, // actual = 0.5%, estimated = 2.0%
      });
      expect(result.overEstimated).toBe(true);
      expect(result.actualSlippagePercent).toBeCloseTo(0.5, 5);
    });

    it('should set overEstimated=false when estimate < actual', () => {
      const estimate: SlippageEstimate = {
        expectedSlippagePercent: 0.1,
        minimumOutput: 999,
        priceImpactPercent: 0.05,
        confidence: 0.95,
      };
      const result = estimator.analyzeExecution({
        pair: 'WETH/USDC',
        preTradeEstimate: estimate,
        actualPrice: 1960,
        expectedPrice: 2000, // actual = 2.0%, estimated = 0.1%
      });
      expect(result.overEstimated).toBe(false);
      expect(result.actualSlippagePercent).toBeCloseTo(2.0, 5);
    });

    it('should handle zero expected price', () => {
      const estimate: SlippageEstimate = {
        expectedSlippagePercent: 0.5,
        minimumOutput: 0,
        priceImpactPercent: 0.45,
        confidence: 0,
      };
      const result = estimator.analyzeExecution({
        pair: 'WETH/USDC',
        preTradeEstimate: estimate,
        actualPrice: 1990,
        expectedPrice: 0,
      });
      expect(result.estimateAccuracy).toBe(0);
      expect(result.actualSlippagePercent).toBe(0);
      expect(result.overEstimated).toBe(false);
    });

    it('should report accuracy between 0 and 1', () => {
      const estimate: SlippageEstimate = {
        expectedSlippagePercent: 1.0,
        minimumOutput: 990,
        priceImpactPercent: 0.95,
        confidence: 0.8,
      };
      const result = estimator.analyzeExecution({
        pair: 'WETH/USDC',
        preTradeEstimate: estimate,
        actualPrice: 1950,
        expectedPrice: 2000, // actual = 2.5%
      });
      expect(result.estimateAccuracy).toBeGreaterThanOrEqual(0);
      expect(result.estimateAccuracy).toBeLessThanOrEqual(1);
    });
  });

  // ===================== getTrackedPairs =====================

  describe('getTrackedPairs', () => {
    it('should return empty array when no fills recorded', () => {
      expect(estimator.getTrackedPairs()).toEqual([]);
    });

    it('should return pairs with recorded fills', () => {
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 });
      estimator.recordFill({ pair: 'WBTC/USDC', expectedPrice: 60000, actualPrice: 59900, amount: 1, timestamp: 2 });
      const pairs = estimator.getTrackedPairs();
      expect(pairs).toContain('WETH/USDC');
      expect(pairs).toContain('WBTC/USDC');
      expect(pairs).toHaveLength(2);
    });
  });

  // ===================== clearHistory =====================

  describe('clearHistory', () => {
    it('should clear specific pair history', () => {
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 });
      estimator.recordFill({ pair: 'WBTC/USDC', expectedPrice: 60000, actualPrice: 59900, amount: 1, timestamp: 2 });

      estimator.clearHistory('WETH/USDC');
      expect(estimator.getTrackedPairs()).toEqual(['WBTC/USDC']);
      expect(estimator.getHistoricalSlippage('WETH/USDC').count).toBe(0);
    });

    it('should clear all history when no pair specified', () => {
      estimator.recordFill({ pair: 'WETH/USDC', expectedPrice: 2000, actualPrice: 1990, amount: 1, timestamp: 1 });
      estimator.recordFill({ pair: 'WBTC/USDC', expectedPrice: 60000, actualPrice: 59900, amount: 1, timestamp: 2 });

      estimator.clearHistory();
      expect(estimator.getTrackedPairs()).toEqual([]);
    });

    it('should be safe to clear non-existent pair', () => {
      estimator.clearHistory('NON_EXISTENT');
      expect(estimator.getTrackedPairs()).toEqual([]);
    });
  });
});
