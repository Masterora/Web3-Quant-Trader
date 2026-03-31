export interface LiquiditySnapshot {
  pool: string;
  protocol: string;
  tokenA: string;
  tokenB: string;
  reserveA: number;
  reserveB: number;
  fee: number;
  totalValueUSD: number;
  lastUpdated: number;
}

export interface LiquidityDepth {
  price: number;
  bidDepthUSD: number;
  askDepthUSD: number;
  spreadBps: number;
}

export class LiquidityAnalyzer {
  private cache: Map<string, LiquiditySnapshot> = new Map();
  private cacheTTLMs: number;

  constructor(cacheTTLMs: number = 30000) {
    this.cacheTTLMs = cacheTTLMs;
  }

  /** Update cache with a snapshot. */
  updateSnapshot(snapshot: LiquiditySnapshot): void {
    this.cache.set(snapshot.pool, snapshot);
  }

  /** Get cached snapshot, returning undefined if expired or missing. */
  getSnapshot(pool: string): LiquiditySnapshot | undefined {
    const snap = this.cache.get(pool);
    if (!snap) return undefined;
    if (Date.now() - snap.lastUpdated > this.cacheTTLMs) {
      this.cache.delete(pool);
      return undefined;
    }
    return snap;
  }

  /** Get all non-expired snapshots for a token pair (matches either direction). */
  getSnapshotsForPair(tokenA: string, tokenB: string): LiquiditySnapshot[] {
    const results: LiquiditySnapshot[] = [];
    for (const snap of this.cache.values()) {
      if (Date.now() - snap.lastUpdated > this.cacheTTLMs) continue;
      if ((snap.tokenA === tokenA && snap.tokenB === tokenB) ||
          (snap.tokenA === tokenB && snap.tokenB === tokenA)) {
        results.push(snap);
      }
    }
    return results;
  }

  /** Calculate depth of liquidity at the current price level. */
  analyzeLiquidityDepth(snapshot: LiquiditySnapshot, priceUSD: number): LiquidityDepth {
    const totalValueUSD = snapshot.totalValueUSD || (snapshot.reserveA + snapshot.reserveB) * priceUSD / 2;
    const midPrice = snapshot.reserveB / snapshot.reserveA;

    // Approximate bid/ask depth (half of reserves each)
    const bidDepthUSD = totalValueUSD / 2;
    const askDepthUSD = totalValueUSD / 2;

    // Spread approximation (fee * 2 for round trip)
    const spreadBps = snapshot.fee * 2;

    return {
      price: midPrice,
      bidDepthUSD,
      askDepthUSD,
      spreadBps,
    };
  }

  /** Rank pools by total value locked (TVL), descending. */
  rankByLiquidity(pools: LiquiditySnapshot[]): LiquiditySnapshot[] {
    return [...pools].sort((a, b) => b.totalValueUSD - a.totalValueUSD);
  }

  /** Clear expired cache entries and return the count of removed entries. */
  clearExpired(): number {
    let cleared = 0;
    const now = Date.now();
    for (const [key, snap] of this.cache) {
      if (now - snap.lastUpdated > this.cacheTTLMs) {
        this.cache.delete(key);
        cleared++;
      }
    }
    return cleared;
  }

  /** Clear the entire cache. */
  clear(): void {
    this.cache.clear();
  }

  /** Return the number of entries currently in cache (including potentially expired). */
  getCacheSize(): number {
    return this.cache.size;
  }
}
