import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MevProtectedDexAdapter, MevDexWrapperConfig } from '../dex/mev-dex-wrapper';
import type { IDexAdapter } from '../dex/dex-interface';
import type { MEVProtector } from '../dex/mev-protection';
import type { SlippageEstimator } from '../dex/slippage-engine';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

function createMockInner(): IDexAdapter {
  return {
    name: 'test_dex',
    network: 'ethereum',
    getPrice: vi.fn().mockResolvedValue(2000),
    getQuote: vi.fn().mockResolvedValue({
      inputAmount: 1000000000000000000n,
      outputAmount: 2000000000n,
      price: 2000,
      priceImpact: 0.1,
      path: ['0xAAA', '0xBBB'],
      fee: 0.003,
    }),
    swap: vi.fn().mockResolvedValue({
      hash: '0x123abc',
      wait: vi.fn().mockResolvedValue({ status: 1 }),
    }),
    approve: vi.fn().mockResolvedValue({ hash: '0xapprove' }),
    allowance: vi.fn().mockResolvedValue(1000000000000000000n),
  };
}

function createMockMevProtector(): MEVProtector {
  return {
    createProtectedTx: vi.fn(),
    getMinimumOutput: vi.fn().mockImplementation((expected: bigint) => expected * 99n / 100n),
    detectSandwich: vi.fn().mockReturnValue({
      isSuspicious: false,
      reason: 'No sandwich pattern detected',
      confidence: 0,
    }),
    buildFlashbotsBundle: vi.fn(),
    isDeadlineExpired: vi.fn().mockReturnValue(false),
    recordTransaction: vi.fn(),
    getAverageGasPrice: vi.fn().mockReturnValue(0n),
    getConfig: vi.fn().mockReturnValue({
      maxSlippagePercent: 1.0,
      deadlineSeconds: 300,
      useFlashbotsProtect: false,
      flashbotsRpcUrl: 'https://rpc.flashbots.net',
      sandwichDetection: true,
      privateTxPool: false,
    }),
    getRecentTxCount: vi.fn().mockReturnValue(0),
  } as unknown as MEVProtector;
}

function createMockSlippageEstimator(): SlippageEstimator {
  return {
    estimateSlippage: vi.fn().mockReturnValue({
      expectedSlippagePercent: 0.15,
      minimumOutput: 1999.7,
      priceImpactPercent: 0.1,
      confidence: 0.9,
    }),
    recordFill: vi.fn(),
    getHistoricalSlippage: vi.fn().mockReturnValue({ mean: 0.1, stdDev: 0.05, count: 10 }),
    getAdaptiveTolerance: vi.fn().mockReturnValue(0.5),
    analyzeExecution: vi.fn(),
    getTrackedPairs: vi.fn().mockReturnValue([]),
    clearHistory: vi.fn(),
    getConfig: vi.fn().mockReturnValue({
      defaultSlippageTolerance: 0.5,
      maxSlippageTolerance: 3.0,
      historyWindowSize: 100,
      adaptiveEnabled: true,
    }),
  } as unknown as SlippageEstimator;
}

describe('MevProtectedDexAdapter', () => {
  let inner: IDexAdapter;
  let mevProtector: MEVProtector;
  let slippageEstimator: SlippageEstimator;
  let wrapper: MevProtectedDexAdapter;

  beforeEach(() => {
    inner = createMockInner();
    mevProtector = createMockMevProtector();
    slippageEstimator = createMockSlippageEstimator();
    wrapper = new MevProtectedDexAdapter(inner, mevProtector, slippageEstimator);
  });

  // ===================== Constructor =====================

  describe('constructor', () => {
    it('should set name as mev_protected_<inner name>', () => {
      expect(wrapper.name).toBe('mev_protected_test_dex');
    });

    it('should set network same as inner adapter', () => {
      expect(wrapper.network).toBe('ethereum');
    });

    it('should apply default config values when none provided', () => {
      const config = wrapper.getConfig();
      expect(config.mode).toBe('public');
      expect(config.maxSlippagePercent).toBe(1.0);
      expect(config.abortOnSandwichRisk).toBe(true);
      expect(config.sandwichConfidenceThreshold).toBe(0.5);
    });

    it('should merge partial config with defaults', () => {
      const custom = new MevProtectedDexAdapter(
        inner,
        mevProtector,
        slippageEstimator,
        { mode: 'flashbots', maxSlippagePercent: 2.5 },
      );
      const config = custom.getConfig();
      expect(config.mode).toBe('flashbots');
      expect(config.maxSlippagePercent).toBe(2.5);
      expect(config.abortOnSandwichRisk).toBe(true);
      expect(config.sandwichConfidenceThreshold).toBe(0.5);
    });

    it('should accept private_builder mode', () => {
      const custom = new MevProtectedDexAdapter(
        inner,
        mevProtector,
        slippageEstimator,
        { mode: 'private_builder' },
      );
      expect(custom.getConfig().mode).toBe('private_builder');
    });
  });

  // ===================== getPrice =====================

  describe('getPrice', () => {
    it('should delegate to inner adapter', async () => {
      const price = await wrapper.getPrice('0xAAA', '0xBBB', 18, 6);
      expect(price).toBe(2000);
      expect(inner.getPrice).toHaveBeenCalledWith('0xAAA', '0xBBB', 18, 6);
    });

    it('should pass through different decimals', async () => {
      await wrapper.getPrice('0xCCC', '0xDDD', 8, 18);
      expect(inner.getPrice).toHaveBeenCalledWith('0xCCC', '0xDDD', 8, 18);
    });
  });

  // ===================== getQuote =====================

  describe('getQuote', () => {
    it('should delegate to inner adapter', async () => {
      const amountIn = 1000000000000000000n;
      const quote = await wrapper.getQuote('0xAAA', '0xBBB', amountIn, 18, 6);
      expect(quote.price).toBe(2000);
      expect(inner.getQuote).toHaveBeenCalledWith('0xAAA', '0xBBB', amountIn, 18, 6);
    });
  });

  // ===================== swap =====================

  describe('swap', () => {
    const tokenIn = '0xAAA';
    const tokenOut = '0xBBB';
    const amountIn = 1000000000000000000n; // 1e18

    it('should call inner.swap with provided minAmountOut', async () => {
      const minOut = 1990000000000000000n;
      await wrapper.swap(tokenIn, tokenOut, amountIn, minOut);
      expect(inner.swap).toHaveBeenCalledWith(tokenIn, tokenOut, amountIn, minOut, undefined);
    });

    it('should increment swapCount on each call', async () => {
      expect(wrapper.getSwapCount()).toBe(0);
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      expect(wrapper.getSwapCount()).toBe(1);
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      expect(wrapper.getSwapCount()).toBe(2);
    });

    it('should call slippageEstimator.estimateSlippage before swapping', async () => {
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      expect(slippageEstimator.estimateSlippage).toHaveBeenCalled();
    });

    it('should record fill in slippage estimator after swap', async () => {
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      expect(slippageEstimator.recordFill).toHaveBeenCalledWith(
        expect.objectContaining({
          pair: `${tokenIn}/${tokenOut}`,
          expectedPrice: 2000,
        }),
      );
    });

    it('should block swap when estimated slippage exceeds maxSlippagePercent', async () => {
      // Make slippage estimate exceed the 1% default
      (slippageEstimator.estimateSlippage as ReturnType<typeof vi.fn>).mockReturnValue({
        expectedSlippagePercent: 2.5,
        minimumOutput: 1950,
        priceImpactPercent: 2.0,
        confidence: 0.7,
      });

      await expect(
        wrapper.swap(tokenIn, tokenOut, amountIn, 1n),
      ).rejects.toThrow('MEV Protection: Slippage too high');
    });

    it('should increment blockedCount when swap is rejected', async () => {
      (slippageEstimator.estimateSlippage as ReturnType<typeof vi.fn>).mockReturnValue({
        expectedSlippagePercent: 5.0,
        minimumOutput: 1900,
        priceImpactPercent: 4.5,
        confidence: 0.5,
      });

      expect(wrapper.getBlockedCount()).toBe(0);
      await expect(wrapper.swap(tokenIn, tokenOut, amountIn, 1n)).rejects.toThrow();
      expect(wrapper.getBlockedCount()).toBe(1);
    });

    it('should not call inner.swap when blocked', async () => {
      (slippageEstimator.estimateSlippage as ReturnType<typeof vi.fn>).mockReturnValue({
        expectedSlippagePercent: 3.0,
        minimumOutput: 1940,
        priceImpactPercent: 2.5,
        confidence: 0.6,
      });

      await expect(wrapper.swap(tokenIn, tokenOut, amountIn, 1n)).rejects.toThrow();
      expect(inner.swap).not.toHaveBeenCalled();
    });

    it('should use mevProtector.getMinimumOutput when minAmountOut is 0', async () => {
      await wrapper.swap(tokenIn, tokenOut, amountIn, 0n);
      expect(mevProtector.getMinimumOutput).toHaveBeenCalled();
    });

    it('should not call mevProtector.getMinimumOutput when minAmountOut is provided', async () => {
      await wrapper.swap(tokenIn, tokenOut, amountIn, 500n);
      expect(mevProtector.getMinimumOutput).not.toHaveBeenCalled();
    });

    it('should pass deadline to inner.swap', async () => {
      const deadline = 1700000000;
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n, deadline);
      expect(inner.swap).toHaveBeenCalledWith(tokenIn, tokenOut, amountIn, 1n, deadline);
    });

    it('should return the TransactionResponse from inner.swap', async () => {
      const result = await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      expect(result).toHaveProperty('hash', '0x123abc');
    });

    it('should work with custom maxSlippagePercent', async () => {
      const lenient = new MevProtectedDexAdapter(
        inner,
        mevProtector,
        slippageEstimator,
        { maxSlippagePercent: 5.0 },
      );

      (slippageEstimator.estimateSlippage as ReturnType<typeof vi.fn>).mockReturnValue({
        expectedSlippagePercent: 3.0,
        minimumOutput: 1940,
        priceImpactPercent: 2.5,
        confidence: 0.6,
      });

      // Should pass because 3.0 < 5.0
      await expect(lenient.swap(tokenIn, tokenOut, amountIn, 1n)).resolves.toBeDefined();
    });

    it('should track multiple successful swaps correctly', async () => {
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);
      await wrapper.swap(tokenIn, tokenOut, amountIn, 1n);

      expect(wrapper.getSwapCount()).toBe(3);
      expect(wrapper.getBlockedCount()).toBe(0);
      expect(slippageEstimator.recordFill).toHaveBeenCalledTimes(3);
    });
  });

  // ===================== approve =====================

  describe('approve', () => {
    it('should delegate to inner adapter', async () => {
      const amount = 1000000000000000000n;
      const result = await wrapper.approve('0xToken', amount);
      expect(inner.approve).toHaveBeenCalledWith('0xToken', amount);
      expect(result).toHaveProperty('hash', '0xapprove');
    });
  });

  // ===================== allowance =====================

  describe('allowance', () => {
    it('should delegate to inner adapter', async () => {
      const result = await wrapper.allowance('0xToken');
      expect(inner.allowance).toHaveBeenCalledWith('0xToken');
      expect(result).toBe(1000000000000000000n);
    });
  });

  // ===================== Metrics =====================

  describe('metrics', () => {
    it('should start swapCount at 0', () => {
      expect(wrapper.getSwapCount()).toBe(0);
    });

    it('should start blockedCount at 0', () => {
      expect(wrapper.getBlockedCount()).toBe(0);
    });

    it('should return correct config via getConfig', () => {
      const config = wrapper.getConfig();
      expect(config).toEqual({
        mode: 'public',
        maxSlippagePercent: 1.0,
        abortOnSandwichRisk: true,
        sandwichConfidenceThreshold: 0.5,
      });
    });

    it('should return a copy from getConfig (not the internal reference)', () => {
      const a = wrapper.getConfig();
      const b = wrapper.getConfig();
      expect(a).toEqual(b);
      expect(a).not.toBe(b);
    });

    it('should return the inner adapter via getInnerAdapter', () => {
      expect(wrapper.getInnerAdapter()).toBe(inner);
    });
  });
});
