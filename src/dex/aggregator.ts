import { IDexAdapter } from './dex-interface';
import { DexQuote } from '../utils/types';

// ---------------------------------------------------------------------------
// Config & Result types
// ---------------------------------------------------------------------------

export interface AggregatorConfig {
  maxSplits?: number;           // default 3
  minSplitPercent?: number;     // default 10 (don't route less than 10%)
  gasPriceGwei?: number;        // default 30
  gasPerSwap?: number;          // default 150000
  ethPriceUSD?: number;         // default 2000
}

export interface RouteQuote {
  dex: string;
  quote: DexQuote;
  gasAdjustedPrice: number;     // price after subtracting gas cost
  gasCostUSD: number;
}

export interface SplitRoute {
  routes: Array<{
    dex: string;
    percentage: number;          // 0-100
    quote: DexQuote;
  }>;
  totalOutputAmount: bigint;
  averagePrice: number;
  totalGasCostUSD: number;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<AggregatorConfig> = {
  maxSplits: 3,
  minSplitPercent: 10,
  gasPriceGwei: 30,
  gasPerSwap: 150000,
  ethPriceUSD: 2000,
};

// ---------------------------------------------------------------------------
// DexAggregator
// ---------------------------------------------------------------------------

export class DexAggregator {
  private adapters: Map<string, IDexAdapter> = new Map();
  private config: Required<AggregatorConfig>;

  constructor(config?: AggregatorConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  // ---- Adapter management -------------------------------------------------

  registerAdapter(adapter: IDexAdapter): void {
    this.adapters.set(adapter.name, adapter);
  }

  removeAdapter(name: string): boolean {
    return this.adapters.delete(name);
  }

  getAdapterNames(): string[] {
    return Array.from(this.adapters.keys());
  }

  // ---- Quoting ------------------------------------------------------------

  /**
   * Get quotes from all registered DEXes in parallel.
   * Failed adapters are silently skipped.
   */
  async getQuotes(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    decimalsIn: number,
    decimalsOut: number,
  ): Promise<RouteQuote[]> {
    const gasCostUSD = this.calculateGasCostUSD();
    const amountInHuman = Number(amountIn) / (10 ** decimalsIn);

    const adapters = Array.from(this.adapters.values());
    const results = await Promise.allSettled(
      adapters.map(adapter =>
        adapter
          .getQuote(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut)
          .then((quote): RouteQuote => ({
            dex: adapter.name,
            quote,
            gasCostUSD,
            gasAdjustedPrice: amountInHuman > 0
              ? quote.price - (gasCostUSD / amountInHuman)
              : quote.price,
          })),
      ),
    );

    const quotes: RouteQuote[] = [];
    for (const result of results) {
      if (result.status === 'fulfilled') {
        quotes.push(result.value);
      }
    }
    return quotes;
  }

  /**
   * Find the best single-DEX route based on gas-adjusted price.
   */
  async findBestRoute(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    decimalsIn: number,
    decimalsOut: number,
  ): Promise<RouteQuote | null> {
    const quotes = await this.getQuotes(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut);
    if (quotes.length === 0) return null;

    return quotes.reduce((best, current) =>
      current.gasAdjustedPrice > best.gasAdjustedPrice ? current : best,
    );
  }

  /**
   * Find an optimal split across multiple DEXes.
   *
   * Algorithm (greedy):
   *  1. Quote the full amount on every DEX.
   *  2. Sort by gas-adjusted price (best first).
   *  3. Split into `numSplits` equal-ish chunks (each >= minSplitPercent%).
   *  4. Allocate the best chunk to the best DEX, next to second-best, etc.
   */
  async findSplitRoute(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    decimalsIn: number,
    decimalsOut: number,
  ): Promise<SplitRoute | null> {
    const quotes = await this.getQuotes(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut);
    if (quotes.length === 0) return null;

    // Sort descending by gas-adjusted price
    quotes.sort((a, b) => b.gasAdjustedPrice - a.gasAdjustedPrice);

    // Determine number of splits
    const maxByPercent = Math.floor(100 / this.config.minSplitPercent);
    let numSplits = Math.min(this.config.maxSplits, quotes.length, maxByPercent);
    if (numSplits < 1) numSplits = 1;

    // Build routes
    const basePercent = Math.floor(100 / numSplits);
    const remainder = 100 - basePercent * numSplits;

    const gasCostPerSwap = this.calculateGasCostUSD();
    const routes: SplitRoute['routes'] = [];
    let totalOutput = 0n;

    for (let i = 0; i < numSplits; i++) {
      const percentage = basePercent + (i === 0 ? remainder : 0);
      const originalQuote = quotes[i].quote;

      // Scale input & output proportionally
      const scaledInput = (amountIn * BigInt(percentage)) / 100n;
      const scaledOutput = (originalQuote.outputAmount * BigInt(percentage)) / 100n;

      routes.push({
        dex: quotes[i].dex,
        percentage,
        quote: {
          ...originalQuote,
          inputAmount: scaledInput,
          outputAmount: scaledOutput,
        },
      });

      totalOutput += scaledOutput;
    }

    // Average price across the whole split
    const amountInHuman = Number(amountIn) / (10 ** decimalsIn);
    const totalOutputHuman = Number(totalOutput) / (10 ** decimalsOut);
    const averagePrice = amountInHuman > 0 ? totalOutputHuman / amountInHuman : 0;

    return {
      routes,
      totalOutputAmount: totalOutput,
      averagePrice,
      totalGasCostUSD: gasCostPerSwap * numSplits,
    };
  }

  // ---- Execution ----------------------------------------------------------

  /**
   * Execute a swap on the best DEX (by gas-adjusted price).
   * Throws if no route is available.
   */
  async executeBestSwap(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    minAmountOut: bigint,
    deadline?: number,
  ): Promise<{ dex: string; tx: any }> {
    // Use 18/18 as default decimals for route selection.
    // The actual swap call does not require decimals.
    const best = await this.findBestRoute(tokenIn, tokenOut, amountIn, 18, 18);
    if (!best) {
      throw new Error('DexAggregator: no route available');
    }

    const adapter = this.adapters.get(best.dex);
    if (!adapter) {
      throw new Error(`DexAggregator: adapter "${best.dex}" not found`);
    }

    const tx = await adapter.swap(tokenIn, tokenOut, amountIn, minAmountOut, deadline);
    return { dex: best.dex, tx };
  }

  // ---- Accessors ----------------------------------------------------------

  getConfig(): Required<AggregatorConfig> {
    return { ...this.config };
  }

  // ---- Private helpers ----------------------------------------------------

  private calculateGasCostUSD(): number {
    return (this.config.gasPriceGwei * this.config.gasPerSwap * this.config.ethPriceUSD) / 1e9;
  }
}
