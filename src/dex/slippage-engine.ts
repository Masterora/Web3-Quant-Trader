export interface SlippageEstimate {
  expectedSlippagePercent: number;
  minimumOutput: number;
  priceImpactPercent: number;
  confidence: number;  // 0-1 how confident the estimate is
}

export interface FillRecord {
  pair: string;
  expectedPrice: number;
  actualPrice: number;
  amount: number;
  timestamp: number;
}

export interface SlippageEngineConfig {
  defaultSlippageTolerance?: number;  // default 0.5 (0.5%)
  maxSlippageTolerance?: number;      // default 3.0 (3%)
  historyWindowSize?: number;         // default 100 fills
  adaptiveEnabled?: boolean;          // default true
}

export class SlippageEstimator {
  private config: Required<SlippageEngineConfig>;
  private fillHistory: Map<string, FillRecord[]> = new Map();  // pair -> fills

  constructor(config?: SlippageEngineConfig) {
    this.config = {
      defaultSlippageTolerance: config?.defaultSlippageTolerance ?? 0.5,
      maxSlippageTolerance: config?.maxSlippageTolerance ?? 3.0,
      historyWindowSize: config?.historyWindowSize ?? 100,
      adaptiveEnabled: config?.adaptiveEnabled ?? true,
    };
  }

  // Estimate slippage using the square-root impact model
  // Impact ~ k * sqrt(amount / liquidity)
  estimateSlippage(params: {
    amount: number;
    liquidity: number;       // total liquidity in the pool
    currentPrice: number;
    impactCoefficient?: number;  // k, default 1.0
  }): SlippageEstimate {
    const { amount, liquidity, currentPrice } = params;
    const k = params.impactCoefficient ?? 1.0;

    if (liquidity <= 0 || amount <= 0) {
      return {
        expectedSlippagePercent: 0,
        minimumOutput: amount * currentPrice,
        priceImpactPercent: 0,
        confidence: 0,
      };
    }

    // Square-root market impact model
    const ratio = amount / liquidity;
    const impactPercent = k * Math.sqrt(ratio) * 100;

    // Slippage = price impact + base spread (estimate 0.05%)
    const baseSpread = 0.05;
    const totalSlippagePercent = impactPercent + baseSpread;

    const expectedOutput = amount * currentPrice;
    const minimumOutput = expectedOutput * (1 - totalSlippagePercent / 100);

    // Confidence decreases as ratio increases (large trades relative to pool = less confident)
    const confidence = Math.max(0, 1 - ratio * 10);

    return {
      expectedSlippagePercent: totalSlippagePercent,
      minimumOutput,
      priceImpactPercent: impactPercent,
      confidence: Math.min(1, Math.max(0, confidence)),
    };
  }

  // Record an actual fill for adaptive slippage
  recordFill(fill: FillRecord): void {
    const fills = this.fillHistory.get(fill.pair) || [];
    fills.push(fill);

    // Keep window size
    if (fills.length > this.config.historyWindowSize) {
      this.fillHistory.set(fill.pair, fills.slice(-this.config.historyWindowSize));
    } else {
      this.fillHistory.set(fill.pair, fills);
    }
  }

  // Calculate actual historical slippage for a pair
  getHistoricalSlippage(pair: string): { mean: number; stdDev: number; count: number } {
    const fills = this.fillHistory.get(pair);
    if (!fills || fills.length === 0) {
      return { mean: 0, stdDev: 0, count: 0 };
    }

    const slippages = fills.map(f => {
      if (f.expectedPrice === 0) return 0;
      return Math.abs((f.actualPrice - f.expectedPrice) / f.expectedPrice) * 100;
    });

    const mean = slippages.reduce((s, v) => s + v, 0) / slippages.length;
    const variance = slippages.length > 1
      ? slippages.reduce((s, v) => s + (v - mean) ** 2, 0) / (slippages.length - 1)
      : 0;

    return { mean, stdDev: Math.sqrt(variance), count: slippages.length };
  }

  // Get adaptive slippage tolerance for a pair
  getAdaptiveTolerance(pair: string): number {
    if (!this.config.adaptiveEnabled) {
      return this.config.defaultSlippageTolerance;
    }

    const historical = this.getHistoricalSlippage(pair);
    if (historical.count < 5) {
      return this.config.defaultSlippageTolerance;
    }

    // Set tolerance to mean + 2*stdDev (covers ~95% of historical fills)
    const adaptive = historical.mean + 2 * historical.stdDev;

    // Clamp between default minimum and max
    return Math.max(
      this.config.defaultSlippageTolerance * 0.5,
      Math.min(this.config.maxSlippageTolerance, adaptive),
    );
  }

  // Compare pre-trade estimate vs post-trade actual
  analyzeExecution(params: {
    pair: string;
    preTradeEstimate: SlippageEstimate;
    actualPrice: number;
    expectedPrice: number;
  }): {
    estimateAccuracy: number;  // how close estimate was to actual (0-1)
    actualSlippagePercent: number;
    overEstimated: boolean;
  } {
    const { expectedPrice, actualPrice, preTradeEstimate } = params;

    if (expectedPrice === 0) {
      return { estimateAccuracy: 0, actualSlippagePercent: 0, overEstimated: false };
    }

    const actualSlippage = Math.abs((actualPrice - expectedPrice) / expectedPrice) * 100;
    const estimatedSlippage = preTradeEstimate.expectedSlippagePercent;

    const error = Math.abs(actualSlippage - estimatedSlippage);
    const maxExpectedError = Math.max(estimatedSlippage, actualSlippage, 0.01);
    const accuracy = Math.max(0, 1 - error / maxExpectedError);

    return {
      estimateAccuracy: accuracy,
      actualSlippagePercent: actualSlippage,
      overEstimated: estimatedSlippage > actualSlippage,
    };
  }

  // Get all pairs with fill history
  getTrackedPairs(): string[] {
    return Array.from(this.fillHistory.keys());
  }

  // Clear history for a pair or all
  clearHistory(pair?: string): void {
    if (pair) {
      this.fillHistory.delete(pair);
    } else {
      this.fillHistory.clear();
    }
  }

  getConfig(): Required<SlippageEngineConfig> {
    return { ...this.config };
  }
}
