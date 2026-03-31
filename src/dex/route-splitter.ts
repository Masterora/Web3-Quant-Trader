export interface PoolLiquidity {
  pool: string;
  protocol: string;     // 'uniswap_v2' | 'uniswap_v3' etc
  reserveA: number;     // in token units
  reserveB: number;
  fee: number;          // basis points (e.g., 30 = 0.3%)
}

export interface RouteSplit {
  pool: string;
  protocol: string;
  proportion: number;   // 0 to 1, all proportions sum to 1
  amountIn: number;
  expectedOut: number;
  slippageBps: number;
}

export interface SplitResult {
  splits: RouteSplit[];
  totalExpectedOut: number;
  totalSlippageBps: number;
  singleBestVenue: { pool: string; expectedOut: number; slippageBps: number };
  improvementBps: number; // how much better splitting is vs single venue
}

export class RouteSplitter {
  /**
   * Predict V2 output using the constant-product AMM formula:
   * out = (amountIn * (10000 - fee) * reserveOut) / (reserveIn * 10000 + amountIn * (10000 - fee))
   */
  predictV2Output(amountIn: number, reserveIn: number, reserveOut: number, feeBps: number = 30): number {
    if (reserveIn <= 0 || reserveOut <= 0 || amountIn <= 0) return 0;
    const amountInWithFee = amountIn * (10000 - feeBps);
    const numerator = amountInWithFee * reserveOut;
    const denominator = reserveIn * 10000 + amountInWithFee;
    return numerator / denominator;
  }

  /**
   * Calculate slippage in basis points vs the ideal (spot) price.
   */
  calculateSlippageBps(amountIn: number, amountOut: number, reserveIn: number, reserveOut: number): number {
    if (reserveIn <= 0 || reserveOut <= 0 || amountIn <= 0) return 0;
    const idealPrice = reserveOut / reserveIn;
    const actualPrice = amountOut / amountIn;
    const slippage = (idealPrice - actualPrice) / idealPrice;
    return Math.max(0, Math.round(slippage * 10000));
  }

  /**
   * Find optimal split across multiple pools using iterative greedy optimization.
   * Starts with equal proportions and iteratively shifts volume toward pools that
   * yield more output, using a decreasing step size for convergence.
   */
  findOptimalSplit(amountIn: number, pools: PoolLiquidity[], maxSplits: number = 5): SplitResult {
    if (pools.length === 0) {
      return {
        splits: [],
        totalExpectedOut: 0,
        totalSlippageBps: 0,
        singleBestVenue: { pool: '', expectedOut: 0, slippageBps: 0 },
        improvementBps: 0,
      };
    }

    // First find the single best venue
    let bestSingleOut = 0;
    let bestSinglePool = pools[0];
    let bestSingleSlippage = 0;
    for (const pool of pools) {
      const out = this.predictV2Output(amountIn, pool.reserveA, pool.reserveB, pool.fee);
      const slip = this.calculateSlippageBps(amountIn, out, pool.reserveA, pool.reserveB);
      if (out > bestSingleOut) {
        bestSingleOut = out;
        bestSinglePool = pool;
        bestSingleSlippage = slip;
      }
    }

    if (pools.length === 1 || maxSplits <= 1) {
      return {
        splits: [{
          pool: bestSinglePool.pool,
          protocol: bestSinglePool.protocol,
          proportion: 1,
          amountIn,
          expectedOut: bestSingleOut,
          slippageBps: bestSingleSlippage,
        }],
        totalExpectedOut: bestSingleOut,
        totalSlippageBps: bestSingleSlippage,
        singleBestVenue: { pool: bestSinglePool.pool, expectedOut: bestSingleOut, slippageBps: bestSingleSlippage },
        improvementBps: 0,
      };
    }

    // Greedy split: try equal splits, then optimize
    const numSplits = Math.min(maxSplits, pools.length);
    const activePools = pools.slice(0, numSplits);

    // Start with equal split proportions
    let proportions = activePools.map(() => 1 / numSplits);

    // Iterative optimization: adjust proportions to maximize total output
    for (let iter = 0; iter < 20; iter++) {
      const step = 0.05 / (1 + iter);  // decreasing step size
      let improved = false;

      for (let i = 0; i < numSplits; i++) {
        for (let j = i + 1; j < numSplits; j++) {
          // Try shifting proportion from j to i
          if (proportions[j] > step) {
            const newProportions = [...proportions];
            newProportions[i] += step;
            newProportions[j] -= step;

            const newOut = this.evaluateSplit(amountIn, activePools, newProportions);
            const curOut = this.evaluateSplit(amountIn, activePools, proportions);

            if (newOut > curOut) {
              proportions = newProportions;
              improved = true;
            } else {
              // Try opposite direction
              const revProportions = [...proportions];
              revProportions[j] += step;
              revProportions[i] -= step;
              if (revProportions[i] >= 0) {
                const revOut = this.evaluateSplit(amountIn, activePools, revProportions);
                if (revOut > curOut) {
                  proportions = revProportions;
                  improved = true;
                }
              }
            }
          }
        }
      }
      if (!improved) break;
    }

    // Filter out near-zero proportions
    const minProportion = 0.01;
    const filtered: { pool: PoolLiquidity; proportion: number }[] = [];
    let totalProportion = 0;
    for (let i = 0; i < numSplits; i++) {
      if (proportions[i] >= minProportion) {
        filtered.push({ pool: activePools[i], proportion: proportions[i] });
        totalProportion += proportions[i];
      }
    }

    // Normalize
    for (const f of filtered) {
      f.proportion /= totalProportion;
    }

    // Build final splits
    const splits: RouteSplit[] = [];
    let totalOut = 0;
    for (const f of filtered) {
      const splitAmount = amountIn * f.proportion;
      const out = this.predictV2Output(splitAmount, f.pool.reserveA, f.pool.reserveB, f.pool.fee);
      const slip = this.calculateSlippageBps(splitAmount, out, f.pool.reserveA, f.pool.reserveB);
      splits.push({
        pool: f.pool.pool,
        protocol: f.pool.protocol,
        proportion: f.proportion,
        amountIn: splitAmount,
        expectedOut: out,
        slippageBps: slip,
      });
      totalOut += out;
    }

    const totalSlippage = bestSingleOut > 0
      ? this.calculateSlippageBps(amountIn, totalOut, bestSinglePool.reserveA, bestSinglePool.reserveB)
      : 0;
    const improvementBps = totalOut > bestSingleOut
      ? Math.round(((totalOut - bestSingleOut) / bestSingleOut) * 10000)
      : 0;

    return {
      splits,
      totalExpectedOut: totalOut,
      totalSlippageBps: totalSlippage,
      singleBestVenue: { pool: bestSinglePool.pool, expectedOut: bestSingleOut, slippageBps: bestSingleSlippage },
      improvementBps,
    };
  }

  private evaluateSplit(amountIn: number, pools: PoolLiquidity[], proportions: number[]): number {
    let total = 0;
    for (let i = 0; i < pools.length; i++) {
      const splitAmt = amountIn * proportions[i];
      total += this.predictV2Output(splitAmt, pools[i].reserveA, pools[i].reserveB, pools[i].fee);
    }
    return total;
  }
}
