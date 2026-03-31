import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DexAggregator } from '../dex/aggregator';
import type { IDexAdapter } from '../dex/dex-interface';
import type { DexQuote } from '../utils/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockAdapter(
  name: string,
  price: number = 2000,
  outputAmount: bigint = 2000_000000n,  // 2000 with 6 decimals
): IDexAdapter {
  return {
    name,
    network: 'ethereum',
    getPrice: vi.fn().mockResolvedValue(price),
    getQuote: vi.fn().mockResolvedValue({
      inputAmount: 1_000000000000000000n,  // 1e18
      outputAmount,
      price,
      priceImpact: 0.1,
      path: ['0xAAA', '0xBBB'],
      fee: 0.003,
    } satisfies DexQuote),
    swap: vi.fn().mockResolvedValue({
      hash: `0x${name}_swap`,
      wait: vi.fn().mockResolvedValue({ status: 1 }),
    }),
    approve: vi.fn().mockResolvedValue({ hash: `0x${name}_approve` }),
    allowance: vi.fn().mockResolvedValue(1_000000000000000000n),
  };
}

function createFailingAdapter(name: string): IDexAdapter {
  return {
    name,
    network: 'ethereum',
    getPrice: vi.fn().mockRejectedValue(new Error('RPC error')),
    getQuote: vi.fn().mockRejectedValue(new Error('Quote failed')),
    swap: vi.fn().mockRejectedValue(new Error('Swap failed')),
    approve: vi.fn().mockResolvedValue(null),
    allowance: vi.fn().mockResolvedValue(0n),
  };
}

// Standard test parameters
const TOKEN_IN = '0xWETH';
const TOKEN_OUT = '0xUSDC';
const AMOUNT_IN = 1_000000000000000000n;  // 1 WETH (18 decimals)
const DECIMALS_IN = 18;
const DECIMALS_OUT = 6;

// Default gas cost: (30 * 150000 * 2000) / 1e9 = 9.0 USD
const DEFAULT_GAS_COST = 9.0;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('DexAggregator', () => {
  let aggregator: DexAggregator;

  beforeEach(() => {
    aggregator = new DexAggregator();
  });

  // ==================== Constructor ========================================

  describe('constructor', () => {
    it('should use default config when no config is provided', () => {
      const config = aggregator.getConfig();
      expect(config.maxSplits).toBe(3);
      expect(config.minSplitPercent).toBe(10);
      expect(config.gasPriceGwei).toBe(30);
      expect(config.gasPerSwap).toBe(150000);
      expect(config.ethPriceUSD).toBe(2000);
    });

    it('should override defaults with provided config', () => {
      const custom = new DexAggregator({
        maxSplits: 5,
        gasPriceGwei: 50,
        ethPriceUSD: 3000,
      });
      const config = custom.getConfig();
      expect(config.maxSplits).toBe(5);
      expect(config.gasPriceGwei).toBe(50);
      expect(config.ethPriceUSD).toBe(3000);
      // Non-overridden defaults should be preserved
      expect(config.minSplitPercent).toBe(10);
      expect(config.gasPerSwap).toBe(150000);
    });

    it('should return a copy from getConfig (not the internal reference)', () => {
      const a = aggregator.getConfig();
      const b = aggregator.getConfig();
      expect(a).toEqual(b);
      expect(a).not.toBe(b);
    });
  });

  // ==================== Adapter management =================================

  describe('registerAdapter / removeAdapter / getAdapterNames', () => {
    it('should start with no adapters', () => {
      expect(aggregator.getAdapterNames()).toEqual([]);
    });

    it('should register an adapter and return its name', () => {
      const adapter = createMockAdapter('uniswap_v2');
      aggregator.registerAdapter(adapter);
      expect(aggregator.getAdapterNames()).toEqual(['uniswap_v2']);
    });

    it('should register multiple adapters', () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2'));
      aggregator.registerAdapter(createMockAdapter('sushiswap'));
      aggregator.registerAdapter(createMockAdapter('curve'));
      expect(aggregator.getAdapterNames()).toHaveLength(3);
      expect(aggregator.getAdapterNames()).toContain('uniswap_v2');
      expect(aggregator.getAdapterNames()).toContain('sushiswap');
      expect(aggregator.getAdapterNames()).toContain('curve');
    });

    it('should overwrite adapter with same name', () => {
      const first = createMockAdapter('uniswap_v2', 2000);
      const second = createMockAdapter('uniswap_v2', 2100);
      aggregator.registerAdapter(first);
      aggregator.registerAdapter(second);
      expect(aggregator.getAdapterNames()).toEqual(['uniswap_v2']);
    });

    it('should remove an adapter and return true', () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2'));
      expect(aggregator.removeAdapter('uniswap_v2')).toBe(true);
      expect(aggregator.getAdapterNames()).toEqual([]);
    });

    it('should return false when removing non-existent adapter', () => {
      expect(aggregator.removeAdapter('nonexistent')).toBe(false);
    });
  });

  // ==================== getQuotes ==========================================

  describe('getQuotes', () => {
    it('should return empty array when no adapters registered', async () => {
      const quotes = await aggregator.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(quotes).toEqual([]);
    });

    it('should fetch quotes from all adapters in parallel', async () => {
      const a1 = createMockAdapter('uniswap_v2', 2000);
      const a2 = createMockAdapter('sushiswap', 1990);
      aggregator.registerAdapter(a1);
      aggregator.registerAdapter(a2);

      const quotes = await aggregator.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(quotes).toHaveLength(2);
      expect(a1.getQuote).toHaveBeenCalledWith(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(a2.getQuote).toHaveBeenCalledWith(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
    });

    it('should skip failing adapters gracefully', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000));
      aggregator.registerAdapter(createFailingAdapter('broken_dex'));

      const quotes = await aggregator.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(quotes).toHaveLength(1);
      expect(quotes[0].dex).toBe('uniswap_v2');
    });

    it('should return empty array when all adapters fail', async () => {
      aggregator.registerAdapter(createFailingAdapter('broken_1'));
      aggregator.registerAdapter(createFailingAdapter('broken_2'));

      const quotes = await aggregator.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(quotes).toEqual([]);
    });

    it('should calculate gas-adjusted price correctly', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000));

      const quotes = await aggregator.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(quotes).toHaveLength(1);

      // Gas cost = (30 * 150000 * 2000) / 1e9 = 9.0 USD
      // amountInHuman = 1e18 / 1e18 = 1.0
      // gasAdjustedPrice = 2000 - (9.0 / 1.0) = 1991.0
      expect(quotes[0].gasCostUSD).toBe(DEFAULT_GAS_COST);
      expect(quotes[0].gasAdjustedPrice).toBe(2000 - DEFAULT_GAS_COST);
    });

    it('should calculate gas cost based on custom config', async () => {
      const custom = new DexAggregator({
        gasPriceGwei: 60,
        gasPerSwap: 200000,
        ethPriceUSD: 3000,
      });
      custom.registerAdapter(createMockAdapter('uniswap_v2', 2000));

      const quotes = await custom.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);

      // Gas cost = (60 * 200000 * 3000) / 1e9 = 36.0 USD
      const expectedGasCost = (60 * 200000 * 3000) / 1e9;
      expect(quotes[0].gasCostUSD).toBe(expectedGasCost);
      expect(quotes[0].gasAdjustedPrice).toBe(2000 - expectedGasCost);
    });

    it('should include the dex name in each quote', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2'));
      aggregator.registerAdapter(createMockAdapter('sushiswap'));

      const quotes = await aggregator.getQuotes(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      const names = quotes.map(q => q.dex);
      expect(names).toContain('uniswap_v2');
      expect(names).toContain('sushiswap');
    });
  });

  // ==================== findBestRoute ======================================

  describe('findBestRoute', () => {
    it('should return null when no adapters are registered', async () => {
      const result = await aggregator.findBestRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).toBeNull();
    });

    it('should return null when all adapters fail', async () => {
      aggregator.registerAdapter(createFailingAdapter('broken'));
      const result = await aggregator.findBestRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).toBeNull();
    });

    it('should return the single available route', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000));
      const result = await aggregator.findBestRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.dex).toBe('uniswap_v2');
    });

    it('should return the route with highest gas-adjusted price', async () => {
      // uniswap_v2: price 2000, gasAdjusted = 2000 - 9 = 1991
      // sushiswap:  price 2010, gasAdjusted = 2010 - 9 = 2001
      // curve:      price 1990, gasAdjusted = 1990 - 9 = 1981
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000));
      aggregator.registerAdapter(createMockAdapter('sushiswap', 2010));
      aggregator.registerAdapter(createMockAdapter('curve', 1990));

      const result = await aggregator.findBestRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.dex).toBe('sushiswap');
      expect(result!.gasAdjustedPrice).toBe(2010 - DEFAULT_GAS_COST);
    });

    it('should pick healthy adapter when one fails', async () => {
      aggregator.registerAdapter(createFailingAdapter('broken_dex'));
      aggregator.registerAdapter(createMockAdapter('working_dex', 1500));

      const result = await aggregator.findBestRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.dex).toBe('working_dex');
    });
  });

  // ==================== findSplitRoute =====================================

  describe('findSplitRoute', () => {
    it('should return null when no adapters are registered', async () => {
      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).toBeNull();
    });

    it('should return null when all adapters fail', async () => {
      aggregator.registerAdapter(createFailingAdapter('broken'));
      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).toBeNull();
    });

    it('should route 100% to single DEX', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000, 2000_000000n));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.routes).toHaveLength(1);
      expect(result!.routes[0].dex).toBe('uniswap_v2');
      expect(result!.routes[0].percentage).toBe(100);
    });

    it('should split evenly across two DEXes', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000, 2000_000000n));
      aggregator.registerAdapter(createMockAdapter('sushiswap', 1990, 1990_000000n));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.routes).toHaveLength(2);

      // Best route gets first allocation (including remainder)
      expect(result!.routes[0].dex).toBe('uniswap_v2');
      expect(result!.routes[0].percentage).toBe(50);
      expect(result!.routes[1].dex).toBe('sushiswap');
      expect(result!.routes[1].percentage).toBe(50);
    });

    it('should split across three DEXes when maxSplits is 3', async () => {
      aggregator.registerAdapter(createMockAdapter('dex_a', 2000, 2000_000000n));
      aggregator.registerAdapter(createMockAdapter('dex_b', 1990, 1990_000000n));
      aggregator.registerAdapter(createMockAdapter('dex_c', 1980, 1980_000000n));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.routes).toHaveLength(3);

      // 100 / 3 = 33 base, remainder = 1 goes to first
      expect(result!.routes[0].percentage).toBe(34);
      expect(result!.routes[1].percentage).toBe(33);
      expect(result!.routes[2].percentage).toBe(33);

      // Total percentages add up to 100
      const totalPercent = result!.routes.reduce((sum, r) => sum + r.percentage, 0);
      expect(totalPercent).toBe(100);
    });

    it('should respect maxSplits even with more adapters', async () => {
      const agg = new DexAggregator({ maxSplits: 2 });
      agg.registerAdapter(createMockAdapter('dex_a', 2000));
      agg.registerAdapter(createMockAdapter('dex_b', 1990));
      agg.registerAdapter(createMockAdapter('dex_c', 1980));
      agg.registerAdapter(createMockAdapter('dex_d', 1970));

      const result = await agg.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.routes).toHaveLength(2);
    });

    it('should respect minSplitPercent', async () => {
      // minSplitPercent = 50 means max 2 splits (floor(100/50))
      const agg = new DexAggregator({ maxSplits: 5, minSplitPercent: 50 });
      agg.registerAdapter(createMockAdapter('dex_a', 2000));
      agg.registerAdapter(createMockAdapter('dex_b', 1990));
      agg.registerAdapter(createMockAdapter('dex_c', 1980));

      const result = await agg.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      // floor(100/50) = 2, so max 2 even though maxSplits is 5 and 3 adapters are available
      expect(result!.routes).toHaveLength(2);
    });

    it('should calculate total output amount correctly', async () => {
      // Single DEX: 100% => full output
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000, 2000_000000n));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      // 100% of 2000_000000n = 2000_000000n
      expect(result!.totalOutputAmount).toBe(2000_000000n);
    });

    it('should calculate totalGasCostUSD for the number of splits', async () => {
      aggregator.registerAdapter(createMockAdapter('dex_a', 2000));
      aggregator.registerAdapter(createMockAdapter('dex_b', 1990));
      aggregator.registerAdapter(createMockAdapter('dex_c', 1980));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      // 3 splits * 9.0 USD = 27.0 USD
      expect(result!.totalGasCostUSD).toBe(DEFAULT_GAS_COST * 3);
    });

    it('should order routes by best gas-adjusted price first', async () => {
      aggregator.registerAdapter(createMockAdapter('cheap_dex', 1900));
      aggregator.registerAdapter(createMockAdapter('best_dex', 2100));
      aggregator.registerAdapter(createMockAdapter('mid_dex', 2000));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      expect(result!.routes[0].dex).toBe('best_dex');
      expect(result!.routes[1].dex).toBe('mid_dex');
      expect(result!.routes[2].dex).toBe('cheap_dex');
    });

    it('should calculate averagePrice from total output and input', async () => {
      aggregator.registerAdapter(createMockAdapter('uniswap_v2', 2000, 2000_000000n));

      const result = await aggregator.findSplitRoute(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, DECIMALS_IN, DECIMALS_OUT);
      expect(result).not.toBeNull();
      // totalOutput = 2000_000000n => 2000.0 (6 decimals)
      // amountIn = 1e18 => 1.0 (18 decimals)
      // averagePrice = 2000.0 / 1.0 = 2000.0
      expect(result!.averagePrice).toBe(2000);
    });
  });

  // ==================== executeBestSwap ====================================

  describe('executeBestSwap', () => {
    it('should throw when no adapters are registered', async () => {
      await expect(
        aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n),
      ).rejects.toThrow('no route available');
    });

    it('should throw when all adapters fail to quote', async () => {
      aggregator.registerAdapter(createFailingAdapter('broken'));

      await expect(
        aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n),
      ).rejects.toThrow('no route available');
    });

    it('should delegate swap to the best adapter', async () => {
      const adapter = createMockAdapter('uniswap_v2', 2000);
      aggregator.registerAdapter(adapter);

      const result = await aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 100n);
      expect(result.dex).toBe('uniswap_v2');
      expect(adapter.swap).toHaveBeenCalledWith(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 100n, undefined);
    });

    it('should choose the best DEX among multiple', async () => {
      const cheaper = createMockAdapter('cheaper', 1900);
      const better = createMockAdapter('better', 2100);
      aggregator.registerAdapter(cheaper);
      aggregator.registerAdapter(better);

      const result = await aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n);
      expect(result.dex).toBe('better');
      expect(better.swap).toHaveBeenCalled();
      expect(cheaper.swap).not.toHaveBeenCalled();
    });

    it('should pass deadline to swap', async () => {
      const adapter = createMockAdapter('uniswap_v2');
      aggregator.registerAdapter(adapter);

      const deadline = 1700000000;
      await aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n, deadline);
      expect(adapter.swap).toHaveBeenCalledWith(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n, deadline);
    });

    it('should return the transaction from the winning adapter', async () => {
      const adapter = createMockAdapter('uniswap_v2');
      aggregator.registerAdapter(adapter);

      const result = await aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n);
      expect(result.tx).toHaveProperty('hash', '0xuniswap_v2_swap');
    });

    it('should skip failing adapter and use working one', async () => {
      aggregator.registerAdapter(createFailingAdapter('broken'));
      const working = createMockAdapter('working', 1800);
      aggregator.registerAdapter(working);

      const result = await aggregator.executeBestSwap(TOKEN_IN, TOKEN_OUT, AMOUNT_IN, 1n);
      expect(result.dex).toBe('working');
      expect(working.swap).toHaveBeenCalled();
    });
  });
});
