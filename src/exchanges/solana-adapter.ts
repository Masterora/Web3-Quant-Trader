import axios, { AxiosInstance } from 'axios';
import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { DexQuote } from '../utils/types';
import { IDexAdapter } from '../dex/dex-interface';

/**
 * Well-known Solana token mint addresses.
 */
const SOLANA_MINTS: Record<string, string> = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
};

/**
 * Solana DEX adapter using Jupiter Aggregator API v6.
 *
 * Methods that only need HTTP (getPrice, getQuote) are fully functional.
 * Methods that require an on-chain wallet (@solana/web3.js) throw a
 * "Not implemented" error until that dependency is added.
 */
export class SolanaJupiterAdapter implements IDexAdapter {
  name = 'jupiter';
  network = 'solana';

  private jupiterApiBase = 'https://quote-api.jup.ag/v6';
  private client: AxiosInstance;
  private logger = getLogger();

  constructor() {
    this.client = axios.create({
      baseURL: this.jupiterApiBase,
      timeout: 15_000,
    });
    this.logger.info('SolanaJupiterAdapter initialized (read-only mode, no wallet)');
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * Resolve a token symbol or mint address to a mint address.
   * If the input already looks like a Solana base58 address (>= 32 chars) it
   * is returned as-is; otherwise we look it up in the well-known table.
   */
  private resolveMint(tokenOrMint: string): string {
    const upper = tokenOrMint.toUpperCase();
    if (SOLANA_MINTS[upper]) {
      return SOLANA_MINTS[upper];
    }
    // Assume it's already a mint address
    return tokenOrMint;
  }

  // ---------------------------------------------------------------------------
  // IDexAdapter implementation
  // ---------------------------------------------------------------------------

  async getPrice(
    tokenA: string,
    tokenB: string,
    decimalsA: number,
    _decimalsB: number,
  ): Promise<number> {
    try {
      const inputMint = this.resolveMint(tokenA);
      const outputMint = this.resolveMint(tokenB);

      // Quote 1 unit of tokenA
      const amountIn = Math.pow(10, decimalsA).toString();

      this.logger.debug(`Fetching Jupiter price: ${tokenA} -> ${tokenB}`);

      const response = await this.client.get('/quote', {
        params: {
          inputMint,
          outputMint,
          amount: amountIn,
          slippageBps: 50, // 0.5 %
        },
      });

      const outAmount = parseFloat(response.data.outAmount);
      const price = outAmount / Math.pow(10, _decimalsB);

      this.logger.debug(`Jupiter price ${tokenA}/${tokenB}: ${price}`);
      return price;
    } catch (err: any) {
      this.logger.error(`Failed to get Jupiter price for ${tokenA}/${tokenB}: ${err.message}`);
      throw err;
    }
  }

  async getQuote(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    decimalsIn: number,
    decimalsOut: number,
  ): Promise<DexQuote> {
    try {
      const inputMint = this.resolveMint(tokenIn);
      const outputMint = this.resolveMint(tokenOut);

      this.logger.debug(
        `Fetching Jupiter quote: ${tokenIn} -> ${tokenOut}, amount: ${amountIn.toString()}`,
      );

      const response = await this.client.get('/quote', {
        params: {
          inputMint,
          outputMint,
          amount: amountIn.toString(),
          slippageBps: 50,
        },
      });

      const data = response.data;
      const outputAmount = BigInt(data.outAmount);
      const inFloat = parseFloat(ethers.formatUnits(amountIn, decimalsIn));
      const outFloat = parseFloat(ethers.formatUnits(outputAmount, decimalsOut));
      const price = outFloat / inFloat;
      const priceImpact = parseFloat(data.priceImpactPct ?? '0') * 100;

      // Build the path from the route plan
      const path: string[] = [inputMint];
      if (Array.isArray(data.routePlan)) {
        for (const step of data.routePlan) {
          const mint = step?.swapInfo?.outputMint;
          if (mint) path.push(mint);
        }
      }
      if (path.length === 1) {
        path.push(outputMint);
      }

      return {
        inputAmount: amountIn,
        outputAmount,
        price,
        priceImpact,
        path,
        fee: 0, // Jupiter aggregates across multiple DEXs; fee varies
      };
    } catch (err: any) {
      this.logger.error(
        `Failed to get Jupiter quote for ${tokenIn}->${tokenOut}: ${err.message}`,
      );
      throw err;
    }
  }

  async swap(
    _tokenIn: string,
    _tokenOut: string,
    _amountIn: bigint,
    _minAmountOut: bigint,
    _deadline?: number,
  ): Promise<ethers.TransactionResponse> {
    throw new Error(
      'SolanaJupiterAdapter.swap() is not implemented: requires @solana/web3.js dependency',
    );
  }

  async approve(_token: string, _amount: bigint): Promise<ethers.TransactionResponse | null> {
    throw new Error(
      'SolanaJupiterAdapter.approve() is not implemented: Solana does not use ERC-20 style approvals',
    );
  }

  async allowance(_token: string): Promise<bigint> {
    throw new Error(
      'SolanaJupiterAdapter.allowance() is not implemented: Solana does not use ERC-20 style allowances',
    );
  }
}
