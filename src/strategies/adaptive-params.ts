export interface ParameterRange {
  name: string;
  current: number;
  min: number;
  max: number;
  step: number;
}

export interface TradeResult {
  pnl: number;
  params: Record<string, number>;
}

export interface AdaptiveParamsConfig {
  evaluationWindow?: number;       // default 20 trades
  maxAdjustmentPercent?: number;   // default 30
  cooldownTrades?: number;         // default 10 (min trades between adjustments)
}

/**
 * Adaptive Parameter Engine
 *
 * Automatically adjusts strategy parameters based on recent trade performance.
 * Uses a simplified Nelder-Mead-inspired approach: when recent performance
 * degrades compared to earlier performance, parameters are nudged toward
 * the center of their allowed range.
 */
export class AdaptiveParams {
  private config: Required<AdaptiveParamsConfig>;
  private tradeResults: TradeResult[] = [];
  private currentParams: Map<string, ParameterRange> = new Map();
  private lastAdjustmentAt: number = 0;  // trade count at last adjustment
  private totalTrades: number = 0;

  constructor(config?: AdaptiveParamsConfig) {
    this.config = {
      evaluationWindow: config?.evaluationWindow ?? 20,
      maxAdjustmentPercent: config?.maxAdjustmentPercent ?? 30,
      cooldownTrades: config?.cooldownTrades ?? 10,
    };
  }

  registerParameter(param: ParameterRange): void {
    this.currentParams.set(param.name, { ...param });
  }

  getParameter(name: string): number | undefined {
    return this.currentParams.get(name)?.current;
  }

  getAllParameters(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [name, range] of this.currentParams) {
      result[name] = range.current;
    }
    return result;
  }

  recordTrade(result: TradeResult): void {
    this.tradeResults.push(result);
    this.totalTrades++;

    // Keep only evaluation window * 2 results to bound memory
    if (this.tradeResults.length > this.config.evaluationWindow * 2) {
      this.tradeResults = this.tradeResults.slice(-this.config.evaluationWindow * 2);
    }
  }

  shouldOptimize(): boolean {
    if (this.tradeResults.length < this.config.evaluationWindow) return false;
    if (this.totalTrades - this.lastAdjustmentAt < this.config.cooldownTrades) return false;
    return true;
  }

  /**
   * Simplified Nelder-Mead-inspired parameter adjustment.
   * Compares recent performance to earlier performance and nudges parameters
   * toward the center of their allowed range when performance degrades.
   */
  optimize(): Record<string, number> {
    if (!this.shouldOptimize()) return this.getAllParameters();

    const window = this.config.evaluationWindow;
    const recent = this.tradeResults.slice(-window);
    const earlier = this.tradeResults.slice(-window * 2, -window);

    if (earlier.length === 0) return this.getAllParameters();

    const recentAvgPnl = recent.reduce((s, t) => s + t.pnl, 0) / recent.length;
    const earlierAvgPnl = earlier.reduce((s, t) => s + t.pnl, 0) / earlier.length;

    // If recent performance is worse, adjust parameters
    if (recentAvgPnl < earlierAvgPnl) {
      const maxAdj = this.config.maxAdjustmentPercent / 100;

      for (const [, range] of this.currentParams) {
        // Move toward center of range if performing poorly
        const center = (range.min + range.max) / 2;
        const direction = center > range.current ? 1 : -1;
        const adjustment = range.current * maxAdj * 0.1 * direction;

        let newValue = range.current + adjustment;
        // Snap to step
        newValue = Math.round(newValue / range.step) * range.step;
        // Clamp to allowed range
        newValue = Math.max(range.min, Math.min(range.max, newValue));
        // Clamp to +/-maxAdjustment% of range center
        const originalCenter = (range.min + range.max) / 2;
        const maxDelta = originalCenter * maxAdj;
        newValue = Math.max(originalCenter - maxDelta, Math.min(originalCenter + maxDelta, newValue));

        range.current = newValue;
      }
    }

    this.lastAdjustmentAt = this.totalTrades;
    return this.getAllParameters();
  }

  reset(): void {
    this.tradeResults = [];
    this.totalTrades = 0;
    this.lastAdjustmentAt = 0;
  }
}
