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

import { FlashLoanArbStrategy, ArbOpportunity } from '../strategies/flash-loan-arb';
import { FlashLoanExecutor, AAVE_V3_POOL_ABI } from '../dex/flash-loan-executor';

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

// ---------------------------------------------------------------------------
// FlashLoanArbStrategy
// ---------------------------------------------------------------------------
describe('FlashLoanArbStrategy', () => {
  let strategy: FlashLoanArbStrategy;
  const pair = 'ETH/USDT';
  const price = 2000;
  const candles = [makeCandle(price)];

  beforeEach(() => {
    strategy = new FlashLoanArbStrategy();
  });

  // ---- Constructor & basics ----

  describe('constructor and defaults', () => {
    it('has name flash_loan_arb', () => {
      expect(strategy.name).toBe('flash_loan_arb');
    });

    it('getMinCandlesRequired returns 1', () => {
      expect(strategy.getMinCandlesRequired()).toBe(1);
    });

    it('uses default config values when none provided', () => {
      // We can verify defaults indirectly — no error thrown
      expect(strategy).toBeDefined();
    });

    it('accepts custom config', () => {
      const custom = new FlashLoanArbStrategy({
        minSpreadPercent: 1.0,
        minNetProfitUSD: 50,
        maxTradeSize: 50000,
        gasPriceGwei: 50,
        gasLimit: 600000,
      });
      expect(custom.name).toBe('flash_loan_arb');
    });
  });

  // ---- setDexPrice ----

  describe('setDexPrice', () => {
    it('stores prices for different DEXes', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2010);
      // Verified indirectly through findBestOpportunity
      const opp = strategy.findBestOpportunity(pair);
      // spread is 0.5% which equals the default minSpread, so should find it
      expect(opp).not.toBeNull();
    });

    it('overwrites price for same DEX and pair', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('uniswap', pair, 2100);
      strategy.setDexPrice('sushiswap', pair, 2100);
      // Both DEXes now have same price, no spread
      const opp = strategy.findBestOpportunity(pair);
      expect(opp).toBeNull();
    });
  });

  // ---- findBestOpportunity ----

  describe('findBestOpportunity', () => {
    it('returns null with fewer than 2 DEXes', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      expect(strategy.findBestOpportunity(pair)).toBeNull();
    });

    it('returns null with zero DEXes', () => {
      expect(strategy.findBestOpportunity(pair)).toBeNull();
    });

    it('finds opportunity when spread exceeds minSpreadPercent', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2020); // 1% spread
      const opp = strategy.findBestOpportunity(pair);
      expect(opp).not.toBeNull();
      expect(opp!.buyDex).toBe('uniswap');
      expect(opp!.sellDex).toBe('sushiswap');
    });

    it('returns null when spread is below minSpreadPercent', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2005); // 0.25% spread
      expect(strategy.findBestOpportunity(pair)).toBeNull();
    });

    it('returns null when net profit is below minNetProfitUSD', () => {
      // Use tiny prices so gross profit is small even with large spread
      const s = new FlashLoanArbStrategy({ minNetProfitUSD: 999999 });
      s.setDexPrice('uniswap', pair, 2000);
      s.setDexPrice('sushiswap', pair, 2100);
      expect(s.findBestOpportunity(pair)).toBeNull();
    });

    it('selects cheapest DEX as buyDex and most expensive as sellDex', () => {
      strategy.setDexPrice('dex_a', pair, 2050);
      strategy.setDexPrice('dex_b', pair, 2000);
      strategy.setDexPrice('dex_c', pair, 2100);
      const opp = strategy.findBestOpportunity(pair);
      expect(opp).not.toBeNull();
      expect(opp!.buyDex).toBe('dex_b');
      expect(opp!.sellDex).toBe('dex_c');
    });

    it('calculates spreadPercent correctly', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040); // 2% spread
      const opp = strategy.findBestOpportunity(pair);
      expect(opp).not.toBeNull();
      expect(opp!.spreadPercent).toBeCloseTo(2.0, 1);
    });

    it('ignores prices <= 0', () => {
      strategy.setDexPrice('uniswap', pair, 0);
      strategy.setDexPrice('sushiswap', pair, 2000);
      expect(strategy.findBestOpportunity(pair)).toBeNull();
    });

    it('uses ETH price for gas cost when pair includes ETH', () => {
      strategy.setDexPrice('uniswap', 'ETH/USDC', 3000);
      strategy.setDexPrice('sushiswap', 'ETH/USDC', 3100);
      const opp = strategy.findBestOpportunity('ETH/USDC');
      expect(opp).not.toBeNull();
      // gas cost should use ETH price of 3000 (buyFrom price)
      // gasCostETH = (30 * 500000) / 1e9 = 0.015
      // gasCostUSD = 0.015 * 3000 = 45
      expect(opp!.gasCostEstimate).toBeCloseTo(45, 0);
    });

    it('uses fallback 2000 for gas cost when pair does not include ETH', () => {
      strategy.setDexPrice('uniswap', 'BTC/USDT', 60000);
      strategy.setDexPrice('sushiswap', 'BTC/USDT', 61200); // 2% spread
      const opp = strategy.findBestOpportunity('BTC/USDT');
      expect(opp).not.toBeNull();
      // gasCostETH = (30 * 500000) / 1e9 = 0.015
      // gasCostUSD = 0.015 * 2000 = 30
      expect(opp!.gasCostEstimate).toBeCloseTo(30, 0);
    });

    it('includes correct fields in the returned opportunity', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);
      const opp = strategy.findBestOpportunity(pair);
      expect(opp).not.toBeNull();
      expect(opp).toHaveProperty('buyDex');
      expect(opp).toHaveProperty('sellDex');
      expect(opp).toHaveProperty('pair', pair);
      expect(opp).toHaveProperty('buyPrice', 2000);
      expect(opp).toHaveProperty('sellPrice', 2040);
      expect(opp).toHaveProperty('spreadPercent');
      expect(opp).toHaveProperty('estimatedProfit');
      expect(opp).toHaveProperty('gasCostEstimate');
      expect(opp).toHaveProperty('netProfit');
      expect(opp).toHaveProperty('timestamp');
    });
  });

  // ---- analyze ----

  describe('analyze', () => {
    it('returns HOLD when no opportunity exists', async () => {
      const signal = await strategy.analyze(candles, pair, price);
      expect(signal.signal).toBe('HOLD');
      expect(signal.reason).toContain('No profitable arb opportunity');
    });

    it('returns BUY when profitable opportunity exists', async () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);
      const signal = await strategy.analyze(candles, pair, price);
      expect(signal.signal).toBe('BUY');
      expect(signal.reason).toContain('Flash arb');
    });

    it('strength scales with spread', async () => {
      // Small spread
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2020); // 1% spread -> strength ~0.5
      const signal1 = await strategy.analyze(candles, pair, price);

      // Reset and use larger spread
      const strategy2 = new FlashLoanArbStrategy();
      strategy2.setDexPrice('uniswap', pair, 2000);
      strategy2.setDexPrice('sushiswap', pair, 2060); // 3% spread -> strength ~1.0 (capped)
      const signal2 = await strategy2.analyze(candles, pair, price);

      expect(signal2.strength).toBeGreaterThan(signal1.strength);
    });

    it('stores opportunity in history', async () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);
      await strategy.analyze(candles, pair, price);
      const opps = strategy.getOpportunities();
      expect(opps.length).toBe(1);
      expect(opps[0].pair).toBe(pair);
    });

    it('trims opportunities to max 100', async () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);

      for (let i = 0; i < 110; i++) {
        await strategy.analyze(candles, pair, price);
      }

      expect(strategy.getOpportunities().length).toBeLessThanOrEqual(100);
    });

    it('signal contains correct strategy name and pair', async () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);
      const signal = await strategy.analyze(candles, pair, price);
      expect(signal.strategy).toBe('flash_loan_arb');
      expect(signal.pair).toBe(pair);
    });

    it('signal strength is clamped between 0 and 1', async () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2200); // 10% spread
      const signal = await strategy.analyze(candles, pair, price);
      expect(signal.strength).toBeGreaterThanOrEqual(0);
      expect(signal.strength).toBeLessThanOrEqual(1);
    });
  });

  // ---- getOpportunities / clearPrices ----

  describe('getOpportunities', () => {
    it('returns a copy of the history array', async () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);
      await strategy.analyze(candles, pair, price);
      const opps1 = strategy.getOpportunities();
      const opps2 = strategy.getOpportunities();
      expect(opps1).toEqual(opps2);
      expect(opps1).not.toBe(opps2); // different array references
    });
  });

  describe('clearPrices', () => {
    it('clears all DEX prices so no opportunities are found', () => {
      strategy.setDexPrice('uniswap', pair, 2000);
      strategy.setDexPrice('sushiswap', pair, 2040);
      strategy.clearPrices();
      expect(strategy.findBestOpportunity(pair)).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// FlashLoanExecutor
// ---------------------------------------------------------------------------
describe('FlashLoanExecutor', () => {
  let executor: FlashLoanExecutor;

  beforeEach(() => {
    executor = new FlashLoanExecutor();
  });

  // ---- Constructor ----

  describe('constructor', () => {
    it('uses default Aave V3 mainnet pool address', () => {
      expect(executor.getPoolAddress()).toBe('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2');
    });

    it('accepts custom pool address', () => {
      const custom = new FlashLoanExecutor('0x1234567890abcdef1234567890abcdef12345678');
      expect(custom.getPoolAddress()).toBe('0x1234567890abcdef1234567890abcdef12345678');
    });
  });

  // ---- encodeFlashLoanParams ----

  describe('encodeFlashLoanParams', () => {
    it('returns correct structure', () => {
      const result = executor.encodeFlashLoanParams({
        loanToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', // USDC
        loanAmount: '1000000000', // 1000 USDC
        swapSteps: [
          {
            dex: 'uniswap',
            router: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
            tokenIn: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
            tokenOut: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            amountIn: '1000000000',
            minAmountOut: '500000000000000000',
          },
        ],
        expectedProfit: '5000000', // 5 USDC
      });

      expect(result.poolAddress).toBe('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2');
      expect(result.asset).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
      expect(result.amount).toBe('1000000000');
      expect(result.calldata).toMatch(/^0x[0-9a-f]+$/);
    });

    it('encodes swap steps as hex in calldata', () => {
      const steps = [{
        dex: 'test',
        router: '0x0000',
        tokenIn: '0x1111',
        tokenOut: '0x2222',
        amountIn: '100',
        minAmountOut: '99',
      }];

      const result = executor.encodeFlashLoanParams({
        loanToken: '0x0000',
        loanAmount: '100',
        swapSteps: steps,
        expectedProfit: '1',
      });

      // Decode the calldata back
      const hexContent = result.calldata.slice(2); // remove 0x
      const decoded = JSON.parse(Buffer.from(hexContent, 'hex').toString());
      expect(decoded).toEqual(steps);
    });
  });

  // ---- calculateFee ----

  describe('calculateFee', () => {
    it('calculates correct 0.05% fee by default', () => {
      // 0.05% of 1000000 = 500
      // floor(0.05 * 100) = 5, so (1000000n * 5n) / 10000n = 500n
      const fee = executor.calculateFee(1000000n);
      expect(fee).toBe(500n);
    });

    it('calculates custom fee percent', () => {
      // 0.1% of 1000000 = 1000
      // floor(0.1 * 100) = 10, so (1000000n * 10n) / 10000n = 1000n
      const fee = executor.calculateFee(1000000n, 0.1);
      expect(fee).toBe(1000n);
    });

    it('returns 0 for zero amount', () => {
      const fee = executor.calculateFee(0n);
      expect(fee).toBe(0n);
    });
  });

  // ---- isProfitable ----

  describe('isProfitable', () => {
    it('returns profitable when spread covers all costs', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,     // 5% spread
        loanAmountUSD: 10000,
        gasCostUSD: 30,
      });
      expect(result.profitable).toBe(true);
      expect(result.netProfitUSD).toBeGreaterThan(0);
    });

    it('returns not profitable when costs exceed spread', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2001,     // 0.05% spread — tiny
        loanAmountUSD: 10000,
        gasCostUSD: 30,
      });
      expect(result.profitable).toBe(false);
      expect(result.netProfitUSD).toBeLessThan(0);
    });

    it('returns correct breakdown fields', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,
        loanAmountUSD: 10000,
        gasCostUSD: 30,
      });
      expect(result.breakdown).toHaveProperty('grossProfit');
      expect(result.breakdown).toHaveProperty('flashFee');
      expect(result.breakdown).toHaveProperty('tradingFees');
      expect(result.breakdown).toHaveProperty('gasCost', 30);
    });

    it('calculates grossProfit correctly', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,
        loanAmountUSD: 10000,
        gasCostUSD: 0,
      });
      // quantity = 10000 / 2000 = 5
      // grossProfit = 5 * (2100 - 2000) = 500
      expect(result.breakdown.grossProfit).toBeCloseTo(500, 2);
    });

    it('applies custom trading fee', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,
        loanAmountUSD: 10000,
        gasCostUSD: 0,
        tradingFeePercent: 0.1, // 0.1% per side
      });
      // tradingFees = 10000 * 0.1 / 100 * 2 = 20
      expect(result.breakdown.tradingFees).toBeCloseTo(20, 2);
    });

    it('applies custom flash loan fee', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,
        loanAmountUSD: 10000,
        gasCostUSD: 0,
        flashLoanFeePercent: 0.09,
      });
      // flashFee = 10000 * 0.09 / 100 = 9
      expect(result.breakdown.flashFee).toBeCloseTo(9, 2);
    });

    it('default trading fee is 0.3%', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,
        loanAmountUSD: 10000,
        gasCostUSD: 0,
      });
      // tradingFees = 10000 * 0.3 / 100 * 2 = 60
      expect(result.breakdown.tradingFees).toBeCloseTo(60, 2);
    });

    it('default flash loan fee is 0.05%', () => {
      const result = executor.isProfitable({
        buyPrice: 2000,
        sellPrice: 2100,
        loanAmountUSD: 10000,
        gasCostUSD: 0,
      });
      // flashFee = 10000 * 0.05 / 100 = 5
      expect(result.breakdown.flashFee).toBeCloseTo(5, 2);
    });
  });

  // ---- getPoolAddress ----

  describe('getPoolAddress', () => {
    it('returns the configured pool address', () => {
      expect(executor.getPoolAddress()).toBe('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2');
    });
  });

  // ---- AAVE_V3_POOL_ABI export ----

  describe('AAVE_V3_POOL_ABI', () => {
    it('exports Aave V3 pool ABI with flashLoanSimple', () => {
      expect(AAVE_V3_POOL_ABI).toBeDefined();
      expect(AAVE_V3_POOL_ABI.length).toBeGreaterThan(0);
      expect(AAVE_V3_POOL_ABI[0]).toContain('flashLoanSimple');
    });
  });
});
