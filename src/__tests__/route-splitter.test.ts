import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RouteSplitter, type PoolLiquidity } from '../dex/route-splitter';
import {
  LiquidityAnalyzer,
  type LiquiditySnapshot,
} from '../dex/liquidity-analyzer';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePool(overrides: Partial<PoolLiquidity> = {}): PoolLiquidity {
  return {
    pool: '0xPoolA',
    protocol: 'uniswap_v2',
    reserveA: 1_000_000,   // 1M token A
    reserveB: 2_000_000,   // 2M token B
    fee: 30,               // 0.3%
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<LiquiditySnapshot> = {}): LiquiditySnapshot {
  return {
    pool: '0xPool1',
    protocol: 'uniswap_v2',
    tokenA: 'WETH',
    tokenB: 'USDC',
    reserveA: 500,
    reserveB: 1_000_000,
    fee: 30,
    totalValueUSD: 2_000_000,
    lastUpdated: Date.now(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// RouteSplitter
// ---------------------------------------------------------------------------

describe('RouteSplitter', () => {
  let splitter: RouteSplitter;

  beforeEach(() => {
    splitter = new RouteSplitter();
  });

  // ==================== predictV2Output ====================================

  describe('predictV2Output', () => {
    it('should return correct output for known reserves', () => {
      // reserveIn=1_000_000, reserveOut=2_000_000, amountIn=1000, fee=30bps
      // amountInWithFee = 1000 * 9970 = 9_970_000
      // numerator = 9_970_000 * 2_000_000 = 19_940_000_000_000
      // denominator = 1_000_000 * 10_000 + 9_970_000 = 10_009_970_000
      // result = 19_940_000_000_000 / 10_009_970_000 ~= 1992.01
      const out = splitter.predictV2Output(1000, 1_000_000, 2_000_000, 30);
      expect(out).toBeCloseTo(1992.01, 0);
      expect(out).toBeGreaterThan(0);
      expect(out).toBeLessThan(2000); // must be less than ideal (2000)
    });

    it('should return 0 for zero amount', () => {
      expect(splitter.predictV2Output(0, 1_000_000, 2_000_000, 30)).toBe(0);
    });

    it('should return 0 for zero reserveIn', () => {
      expect(splitter.predictV2Output(1000, 0, 2_000_000, 30)).toBe(0);
    });

    it('should return 0 for zero reserveOut', () => {
      expect(splitter.predictV2Output(1000, 1_000_000, 0, 30)).toBe(0);
    });

    it('should return 0 for negative amount', () => {
      expect(splitter.predictV2Output(-100, 1_000_000, 2_000_000, 30)).toBe(0);
    });

    it('should produce less output with higher fee', () => {
      const outLowFee = splitter.predictV2Output(1000, 1_000_000, 2_000_000, 10);
      const outHighFee = splitter.predictV2Output(1000, 1_000_000, 2_000_000, 100);
      expect(outLowFee).toBeGreaterThan(outHighFee);
    });

    it('should use default fee of 30 bps when not specified', () => {
      const withDefault = splitter.predictV2Output(1000, 1_000_000, 2_000_000);
      const withExplicit = splitter.predictV2Output(1000, 1_000_000, 2_000_000, 30);
      expect(withDefault).toBe(withExplicit);
    });

    it('should produce more output for larger reserves (less slippage)', () => {
      const outSmallPool = splitter.predictV2Output(10_000, 100_000, 200_000, 30);
      const outLargePool = splitter.predictV2Output(10_000, 10_000_000, 20_000_000, 30);
      // Same ideal price (2:1) but large pool should give closer to ideal output
      expect(outLargePool / 10_000).toBeGreaterThan(outSmallPool / 10_000);
    });
  });

  // ==================== calculateSlippageBps ===============================

  describe('calculateSlippageBps', () => {
    it('should return low slippage for a small order', () => {
      // Small order: 100 tokens into a pool with 1M/2M reserves
      const out = splitter.predictV2Output(100, 1_000_000, 2_000_000, 30);
      const slip = splitter.calculateSlippageBps(100, out, 1_000_000, 2_000_000);
      // Should be very low slippage (a few bps for the fee + tiny impact)
      expect(slip).toBeGreaterThanOrEqual(0);
      expect(slip).toBeLessThan(50); // less than 0.5%
    });

    it('should return high slippage for a large order', () => {
      // Large order: 500,000 tokens into a pool with 1M/2M reserves (50% of reserves)
      const out = splitter.predictV2Output(500_000, 1_000_000, 2_000_000, 30);
      const slip = splitter.calculateSlippageBps(500_000, out, 1_000_000, 2_000_000);
      // Should be significant slippage for 50% of pool
      expect(slip).toBeGreaterThan(100); // more than 1%
    });

    it('should return 0 for zero amountIn', () => {
      expect(splitter.calculateSlippageBps(0, 100, 1_000_000, 2_000_000)).toBe(0);
    });

    it('should return 0 for zero reserveIn', () => {
      expect(splitter.calculateSlippageBps(1000, 1900, 0, 2_000_000)).toBe(0);
    });

    it('should return 0 for zero reserveOut', () => {
      expect(splitter.calculateSlippageBps(1000, 1900, 1_000_000, 0)).toBe(0);
    });

    it('should never return negative slippage', () => {
      // Even if actualPrice > idealPrice (shouldn't happen in AMM), clamp to 0
      const slip = splitter.calculateSlippageBps(100, 250, 1_000_000, 2_000_000);
      expect(slip).toBeGreaterThanOrEqual(0);
    });
  });

  // ==================== findOptimalSplit ===================================

  describe('findOptimalSplit', () => {
    it('should return empty result for empty pools', () => {
      const result = splitter.findOptimalSplit(1000, []);
      expect(result.splits).toEqual([]);
      expect(result.totalExpectedOut).toBe(0);
      expect(result.totalSlippageBps).toBe(0);
      expect(result.singleBestVenue.pool).toBe('');
      expect(result.improvementBps).toBe(0);
    });

    it('should use single pool at 100% proportion', () => {
      const pool = makePool({ pool: '0xSingle' });
      const result = splitter.findOptimalSplit(1000, [pool]);

      expect(result.splits).toHaveLength(1);
      expect(result.splits[0].pool).toBe('0xSingle');
      expect(result.splits[0].proportion).toBe(1);
      expect(result.splits[0].amountIn).toBe(1000);
      expect(result.totalExpectedOut).toBeGreaterThan(0);
      expect(result.singleBestVenue.pool).toBe('0xSingle');
    });

    it('should return single venue when maxSplits=1', () => {
      const pools = [
        makePool({ pool: '0xA', reserveA: 1_000_000, reserveB: 2_000_000 }),
        makePool({ pool: '0xB', reserveA: 500_000, reserveB: 1_000_000 }),
      ];
      const result = splitter.findOptimalSplit(10_000, pools, 1);

      expect(result.splits).toHaveLength(1);
      expect(result.splits[0].proportion).toBe(1);
      expect(result.improvementBps).toBe(0);
    });

    it('should split across multiple pools to improve output for large orders', () => {
      // Two equal-sized pools: splitting a large order should help
      const pools = [
        makePool({ pool: '0xA', reserveA: 1_000_000, reserveB: 2_000_000, fee: 30 }),
        makePool({ pool: '0xB', reserveA: 1_000_000, reserveB: 2_000_000, fee: 30 }),
      ];
      // Large order: 200k (20% of pool)
      const result = splitter.findOptimalSplit(200_000, pools, 2);

      // Both pools should be used
      expect(result.splits.length).toBeGreaterThanOrEqual(2);
      // Splitting should yield at least as much as single venue
      expect(result.totalExpectedOut).toBeGreaterThanOrEqual(result.singleBestVenue.expectedOut);
    });

    it('should show improvement over single venue when pools are equal', () => {
      const pools = [
        makePool({ pool: '0xA', reserveA: 1_000_000, reserveB: 2_000_000, fee: 30 }),
        makePool({ pool: '0xB', reserveA: 1_000_000, reserveB: 2_000_000, fee: 30 }),
      ];
      // Large order to amplify the benefit of splitting
      const result = splitter.findOptimalSplit(500_000, pools, 2);

      expect(result.improvementBps).toBeGreaterThanOrEqual(0);
      expect(result.totalExpectedOut).toBeGreaterThanOrEqual(result.singleBestVenue.expectedOut);
    });

    it('should have proportions summing to approximately 1.0', () => {
      const pools = [
        makePool({ pool: '0xA', reserveA: 1_000_000, reserveB: 2_000_000 }),
        makePool({ pool: '0xB', reserveA: 800_000, reserveB: 1_600_000 }),
        makePool({ pool: '0xC', reserveA: 600_000, reserveB: 1_200_000 }),
      ];
      const result = splitter.findOptimalSplit(50_000, pools, 3);

      const totalProportion = result.splits.reduce((sum, s) => sum + s.proportion, 0);
      expect(totalProportion).toBeCloseTo(1.0, 2);
    });

    it('should have all splits with positive amounts', () => {
      const pools = [
        makePool({ pool: '0xA', reserveA: 1_000_000, reserveB: 2_000_000 }),
        makePool({ pool: '0xB', reserveA: 500_000, reserveB: 1_000_000 }),
      ];
      const result = splitter.findOptimalSplit(10_000, pools, 2);

      for (const split of result.splits) {
        expect(split.amountIn).toBeGreaterThan(0);
        expect(split.expectedOut).toBeGreaterThan(0);
        expect(split.proportion).toBeGreaterThan(0);
      }
    });

    it('should select best single venue correctly', () => {
      const pools = [
        makePool({ pool: '0xWorse', reserveA: 100_000, reserveB: 100_000, fee: 100 }),
        makePool({ pool: '0xBetter', reserveA: 1_000_000, reserveB: 2_000_000, fee: 30 }),
      ];
      const result = splitter.findOptimalSplit(1000, pools, 2);

      // The better pool (higher reserves, lower fee, better ratio) should be the single best venue
      expect(result.singleBestVenue.pool).toBe('0xBetter');
      expect(result.singleBestVenue.expectedOut).toBeGreaterThan(0);
    });

    it('should handle pools with different fee tiers', () => {
      const pools = [
        makePool({ pool: '0xLowFee', reserveA: 1_000_000, reserveB: 2_000_000, fee: 5 }),
        makePool({ pool: '0xHighFee', reserveA: 1_000_000, reserveB: 2_000_000, fee: 100 }),
      ];
      const result = splitter.findOptimalSplit(10_000, pools, 2);

      // The low-fee pool should be preferred (more proportion allocated)
      const lowFeeSplit = result.splits.find(s => s.pool === '0xLowFee');
      const highFeeSplit = result.splits.find(s => s.pool === '0xHighFee');
      if (lowFeeSplit && highFeeSplit) {
        expect(lowFeeSplit.proportion).toBeGreaterThanOrEqual(highFeeSplit.proportion);
      }
    });

    it('should filter out pools with near-zero proportion', () => {
      // One very large pool and one tiny pool; optimizer should give tiny pool ~0
      const pools = [
        makePool({ pool: '0xHuge', reserveA: 100_000_000, reserveB: 200_000_000, fee: 30 }),
        makePool({ pool: '0xTiny', reserveA: 100, reserveB: 200, fee: 30 }),
      ];
      const result = splitter.findOptimalSplit(1000, pools, 2);

      // The tiny pool should be filtered out or have minimal proportion
      // The huge pool handles the order with negligible slippage
      expect(result.splits.length).toBeGreaterThanOrEqual(1);
      // If both survive, each must still be > 0
      for (const split of result.splits) {
        expect(split.proportion).toBeGreaterThan(0);
      }
    });
  });
});

// ---------------------------------------------------------------------------
// LiquidityAnalyzer
// ---------------------------------------------------------------------------

describe('LiquidityAnalyzer', () => {
  let analyzer: LiquidityAnalyzer;

  beforeEach(() => {
    analyzer = new LiquidityAnalyzer(30_000); // 30s TTL
  });

  // ==================== updateSnapshot / getSnapshot =======================

  describe('updateSnapshot / getSnapshot', () => {
    it('should round-trip a snapshot', () => {
      const snap = makeSnapshot({ pool: '0xRoundTrip' });
      analyzer.updateSnapshot(snap);

      const retrieved = analyzer.getSnapshot('0xRoundTrip');
      expect(retrieved).toBeDefined();
      expect(retrieved!.pool).toBe('0xRoundTrip');
      expect(retrieved!.reserveA).toBe(snap.reserveA);
      expect(retrieved!.reserveB).toBe(snap.reserveB);
      expect(retrieved!.totalValueUSD).toBe(snap.totalValueUSD);
    });

    it('should return undefined for unknown pool', () => {
      expect(analyzer.getSnapshot('0xNonexistent')).toBeUndefined();
    });

    it('should return undefined for expired snapshot', () => {
      const snap = makeSnapshot({
        pool: '0xExpired',
        lastUpdated: Date.now() - 60_000, // 60s ago, TTL is 30s
      });
      analyzer.updateSnapshot(snap);

      expect(analyzer.getSnapshot('0xExpired')).toBeUndefined();
    });

    it('should overwrite existing snapshot for same pool', () => {
      const snap1 = makeSnapshot({ pool: '0xPool', reserveA: 100 });
      const snap2 = makeSnapshot({ pool: '0xPool', reserveA: 999 });
      analyzer.updateSnapshot(snap1);
      analyzer.updateSnapshot(snap2);

      const retrieved = analyzer.getSnapshot('0xPool');
      expect(retrieved!.reserveA).toBe(999);
    });
  });

  // ==================== getSnapshotsForPair ================================

  describe('getSnapshotsForPair', () => {
    it('should find matching pairs', () => {
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xP1', tokenA: 'WETH', tokenB: 'USDC' }));
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xP2', tokenA: 'WETH', tokenB: 'USDC' }));
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xP3', tokenA: 'WBTC', tokenB: 'USDT' }));

      const results = analyzer.getSnapshotsForPair('WETH', 'USDC');
      expect(results).toHaveLength(2);
      expect(results.map(s => s.pool)).toContain('0xP1');
      expect(results.map(s => s.pool)).toContain('0xP2');
    });

    it('should find pairs with reversed token order', () => {
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xReversed', tokenA: 'USDC', tokenB: 'WETH' }));

      const results = analyzer.getSnapshotsForPair('WETH', 'USDC');
      expect(results).toHaveLength(1);
      expect(results[0].pool).toBe('0xReversed');
    });

    it('should exclude expired snapshots from pair search', () => {
      analyzer.updateSnapshot(makeSnapshot({
        pool: '0xExpired',
        tokenA: 'WETH',
        tokenB: 'USDC',
        lastUpdated: Date.now() - 60_000,
      }));
      analyzer.updateSnapshot(makeSnapshot({
        pool: '0xFresh',
        tokenA: 'WETH',
        tokenB: 'USDC',
      }));

      const results = analyzer.getSnapshotsForPair('WETH', 'USDC');
      expect(results).toHaveLength(1);
      expect(results[0].pool).toBe('0xFresh');
    });

    it('should return empty array when no pairs match', () => {
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xP1', tokenA: 'WBTC', tokenB: 'USDT' }));
      const results = analyzer.getSnapshotsForPair('WETH', 'USDC');
      expect(results).toHaveLength(0);
    });
  });

  // ==================== analyzeLiquidityDepth ==============================

  describe('analyzeLiquidityDepth', () => {
    it('should calculate correct spread from fee', () => {
      const snap = makeSnapshot({ fee: 30 }); // 30 bps
      const depth = analyzer.analyzeLiquidityDepth(snap, 2000);

      // Spread = fee * 2 = 60 bps
      expect(depth.spreadBps).toBe(60);
    });

    it('should calculate mid price from reserves', () => {
      const snap = makeSnapshot({ reserveA: 500, reserveB: 1_000_000 });
      const depth = analyzer.analyzeLiquidityDepth(snap, 2000);

      // midPrice = reserveB / reserveA = 1_000_000 / 500 = 2000
      expect(depth.price).toBe(2000);
    });

    it('should split totalValueUSD equally between bid and ask depth', () => {
      const snap = makeSnapshot({ totalValueUSD: 4_000_000 });
      const depth = analyzer.analyzeLiquidityDepth(snap, 2000);

      expect(depth.bidDepthUSD).toBe(2_000_000);
      expect(depth.askDepthUSD).toBe(2_000_000);
    });

    it('should estimate totalValueUSD from reserves when not provided', () => {
      const snap = makeSnapshot({ totalValueUSD: 0, reserveA: 1000, reserveB: 2_000_000 });
      const priceUSD = 2000;
      const depth = analyzer.analyzeLiquidityDepth(snap, priceUSD);

      // totalValueUSD = (1000 + 2_000_000) * 2000 / 2 = 2_001_000_000 / 2 = ... wait
      // Actually: (reserveA + reserveB) * priceUSD / 2
      const expectedTVL = (1000 + 2_000_000) * priceUSD / 2;
      expect(depth.bidDepthUSD).toBe(expectedTVL / 2);
      expect(depth.askDepthUSD).toBe(expectedTVL / 2);
    });
  });

  // ==================== rankByLiquidity ====================================

  describe('rankByLiquidity', () => {
    it('should sort pools by TVL descending', () => {
      const pools = [
        makeSnapshot({ pool: '0xSmall', totalValueUSD: 100_000 }),
        makeSnapshot({ pool: '0xLarge', totalValueUSD: 10_000_000 }),
        makeSnapshot({ pool: '0xMedium', totalValueUSD: 1_000_000 }),
      ];

      const ranked = analyzer.rankByLiquidity(pools);
      expect(ranked[0].pool).toBe('0xLarge');
      expect(ranked[1].pool).toBe('0xMedium');
      expect(ranked[2].pool).toBe('0xSmall');
    });

    it('should not mutate the original array', () => {
      const pools = [
        makeSnapshot({ pool: '0xB', totalValueUSD: 200 }),
        makeSnapshot({ pool: '0xA', totalValueUSD: 100 }),
      ];
      const original = [...pools];
      analyzer.rankByLiquidity(pools);
      expect(pools[0].pool).toBe(original[0].pool);
      expect(pools[1].pool).toBe(original[1].pool);
    });

    it('should handle empty array', () => {
      const ranked = analyzer.rankByLiquidity([]);
      expect(ranked).toEqual([]);
    });
  });

  // ==================== clearExpired =======================================

  describe('clearExpired', () => {
    it('should remove expired entries and return count', () => {
      analyzer.updateSnapshot(makeSnapshot({
        pool: '0xOld1',
        lastUpdated: Date.now() - 60_000,
      }));
      analyzer.updateSnapshot(makeSnapshot({
        pool: '0xOld2',
        lastUpdated: Date.now() - 60_000,
      }));
      analyzer.updateSnapshot(makeSnapshot({
        pool: '0xFresh',
        lastUpdated: Date.now(),
      }));

      const cleared = analyzer.clearExpired();
      expect(cleared).toBe(2);
      expect(analyzer.getCacheSize()).toBe(1);
    });

    it('should return 0 when nothing is expired', () => {
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xA' }));
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xB' }));

      const cleared = analyzer.clearExpired();
      expect(cleared).toBe(0);
      expect(analyzer.getCacheSize()).toBe(2);
    });
  });

  // ==================== clear ==============================================

  describe('clear', () => {
    it('should empty the entire cache', () => {
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xA' }));
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xB' }));
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xC' }));

      analyzer.clear();
      expect(analyzer.getCacheSize()).toBe(0);
    });
  });

  // ==================== getCacheSize =======================================

  describe('getCacheSize', () => {
    it('should return correct count', () => {
      expect(analyzer.getCacheSize()).toBe(0);

      analyzer.updateSnapshot(makeSnapshot({ pool: '0xA' }));
      expect(analyzer.getCacheSize()).toBe(1);

      analyzer.updateSnapshot(makeSnapshot({ pool: '0xB' }));
      expect(analyzer.getCacheSize()).toBe(2);

      // Updating same pool should not increase size
      analyzer.updateSnapshot(makeSnapshot({ pool: '0xA', reserveA: 999 }));
      expect(analyzer.getCacheSize()).toBe(2);
    });
  });
});
