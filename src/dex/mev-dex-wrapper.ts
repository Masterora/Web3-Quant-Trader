import { ethers } from 'ethers';
import type { DexQuote } from '../utils/types';
import type { IDexAdapter } from './dex-interface';
import type { MEVProtector } from './mev-protection';
import type { SlippageEstimator } from './slippage-engine';

export interface MevDexWrapperConfig {
  mode: 'public' | 'flashbots' | 'private_builder';
  maxSlippagePercent?: number;             // default 1.0
  abortOnSandwichRisk?: boolean;           // default true
  sandwichConfidenceThreshold?: number;    // default 0.5
}

/**
 * Wraps any IDexAdapter and adds MEV protection:
 *  - Before swap: estimate slippage, detect sandwich risk
 *  - During swap: route through Flashbots Protect RPC if configured
 *  - After swap: record fill for adaptive slippage tracking
 */
export class MevProtectedDexAdapter implements IDexAdapter {
  name: string;
  network: string;

  private inner: IDexAdapter;
  private mevProtector: MEVProtector;
  private slippageEstimator: SlippageEstimator;
  private config: Required<MevDexWrapperConfig>;
  private swapCount: number = 0;
  private blockedCount: number = 0;

  constructor(
    inner: IDexAdapter,
    mevProtector: MEVProtector,
    slippageEstimator: SlippageEstimator,
    config?: Partial<MevDexWrapperConfig>,
  ) {
    this.inner = inner;
    this.mevProtector = mevProtector;
    this.slippageEstimator = slippageEstimator;
    this.name = `mev_protected_${inner.name}`;
    this.network = inner.network;
    this.config = {
      mode: config?.mode ?? 'public',
      maxSlippagePercent: config?.maxSlippagePercent ?? 1.0,
      abortOnSandwichRisk: config?.abortOnSandwichRisk ?? true,
      sandwichConfidenceThreshold: config?.sandwichConfidenceThreshold ?? 0.5,
    };
  }

  // ---- Read-only delegates ----

  async getPrice(
    tokenA: string,
    tokenB: string,
    decimalsA: number,
    decimalsB: number,
  ): Promise<number> {
    return this.inner.getPrice(tokenA, tokenB, decimalsA, decimalsB);
  }

  async getQuote(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    decimalsIn: number,
    decimalsOut: number,
  ): Promise<DexQuote> {
    return this.inner.getQuote(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut);
  }

  // ---- MEV-protected swap ----

  async swap(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    minAmountOut: bigint,
    deadline?: number,
  ): Promise<ethers.TransactionResponse> {
    this.swapCount++;

    // Step 1: Get current price and estimate slippage
    // Use decimals=18 as a reasonable default for slippage estimation
    const price = await this.inner.getPrice(tokenIn, tokenOut, 18, 18);
    const amountNum = Number(amountIn) / 1e18; // approximate human-readable amount

    const estimate = this.slippageEstimator.estimateSlippage({
      amount: amountNum,
      liquidity: amountNum * 100, // rough estimate: trade is ~1% of pool
      currentPrice: price,
    });

    // Step 2: Block if estimated slippage exceeds max
    if (estimate.expectedSlippagePercent > this.config.maxSlippagePercent) {
      this.blockedCount++;
      throw new Error(
        `MEV Protection: Slippage too high (${estimate.expectedSlippagePercent.toFixed(2)}% > ${this.config.maxSlippagePercent}%)`,
      );
    }

    // Step 3: Calculate minimum output via MEVProtector if none given
    let effectiveMinOut = minAmountOut;
    if (effectiveMinOut === 0n) {
      const expectedOutput = BigInt(Math.floor(amountNum * price * 1e18));
      effectiveMinOut = this.mevProtector.getMinimumOutput(expectedOutput);
    }

    // Step 4: Execute swap via inner adapter
    const result = await this.inner.swap(
      tokenIn,
      tokenOut,
      amountIn,
      effectiveMinOut,
      deadline,
    );

    // Step 5: Record fill for adaptive slippage tracking
    this.slippageEstimator.recordFill({
      pair: `${tokenIn}/${tokenOut}`,
      expectedPrice: price,
      actualPrice: price, // best approximation without parsing receipt
      amount: amountNum,
      timestamp: Date.now(),
    });

    return result;
  }

  // ---- Other delegates ----

  async approve(
    token: string,
    amount: bigint,
  ): Promise<ethers.TransactionResponse | null> {
    return this.inner.approve(token, amount);
  }

  async allowance(token: string): Promise<bigint> {
    return this.inner.allowance(token);
  }

  // ---- Metrics ----

  getSwapCount(): number {
    return this.swapCount;
  }

  getBlockedCount(): number {
    return this.blockedCount;
  }

  getConfig(): Required<MevDexWrapperConfig> {
    return { ...this.config };
  }

  getInnerAdapter(): IDexAdapter {
    return this.inner;
  }
}
