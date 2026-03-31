/**
 * Adaptive Position Sizing + Frequency Throttle
 *
 * Dynamically scales position sizes and trading frequency based on recent
 * win rate and consecutive loss streaks. When performance degrades,
 * positions are reduced and frequency is lowered automatically.
 */

export interface AdaptiveThrottleConfig {
  /** How many recent trades to consider for win rate (default: 50) */
  windowSize?: number;
  /** How many consecutive losses before fully pausing (default: 8) */
  consecutiveLossLimit?: number;
}

export interface AdaptiveThrottleStatus {
  winRate: number;
  consecutiveLosses: number;
  positionScale: number;
  frequencyScale: number;
  isPaused: boolean;
}

interface TradeRecord {
  timestamp: number;
  pnl: number;
}

export class AdaptiveThrottle {
  private recentTrades: TradeRecord[] = [];
  private consecutiveLosses: number = 0;
  private lastThrottleUpdate: number = 0;

  private readonly windowSize: number;
  private readonly consecutiveLossLimit: number;

  constructor(config?: AdaptiveThrottleConfig) {
    this.windowSize = config?.windowSize ?? 50;
    this.consecutiveLossLimit = config?.consecutiveLossLimit ?? 8;
  }

  /**
   * Record a trade result. Adds to the sliding window and updates
   * the consecutive loss counter.
   */
  recordTradeResult(pnl: number): void {
    this.recentTrades.push({ timestamp: Date.now(), pnl });

    // Maintain sliding window
    if (this.recentTrades.length > this.windowSize) {
      this.recentTrades = this.recentTrades.slice(-this.windowSize);
    }

    // Update consecutive losses
    if (pnl < 0) {
      this.consecutiveLosses++;
    } else {
      this.consecutiveLosses = 0;
    }

    this.lastThrottleUpdate = Date.now();
  }

  /**
   * Returns a 0.0-1.0 multiplier for position sizing based on recent
   * win rate and consecutive loss streaks.
   */
  getPositionScale(): number {
    // No trades yet -- benefit of the doubt
    if (this.recentTrades.length === 0) {
      return 1.0;
    }

    // Check consecutive loss override first (highest priority)
    if (this.consecutiveLosses >= this.consecutiveLossLimit) {
      return 0.0;
    }

    const winRate = this.calculateWinRate();

    // Base scale from win rate tiers
    let scale: number;
    if (winRate > 0.6) {
      scale = 1.0;
    } else if (winRate >= 0.4) {
      scale = 0.7;
    } else if (winRate >= 0.2) {
      scale = 0.3;
    } else {
      return 0.0; // paused
    }

    // Apply consecutive loss adjustment
    if (this.consecutiveLosses >= 5) {
      scale *= 0.25;
    } else if (this.consecutiveLosses >= 3) {
      scale *= 0.5;
    }

    return scale;
  }

  /**
   * Returns a 0.0-1.0 multiplier for trading frequency based on
   * recent win rate.
   */
  getFrequencyScale(): number {
    if (this.recentTrades.length === 0) {
      return 1.0;
    }

    const winRate = this.calculateWinRate();

    if (winRate > 0.6) {
      return 1.0;
    } else if (winRate >= 0.4) {
      return 0.5;
    } else if (winRate >= 0.2) {
      return 0.25;
    } else {
      return 0.0;
    }
  }

  /**
   * Returns false if trading should be paused (position or frequency
   * scale is zero).
   */
  shouldTrade(): boolean {
    return this.getPositionScale() > 0 && this.getFrequencyScale() > 0;
  }

  /**
   * Returns the current throttle status for monitoring/dashboards.
   */
  getStatus(): AdaptiveThrottleStatus {
    const winRate = this.recentTrades.length === 0 ? 0 : this.calculateWinRate();
    return {
      winRate,
      consecutiveLosses: this.consecutiveLosses,
      positionScale: this.getPositionScale(),
      frequencyScale: this.getFrequencyScale(),
      isPaused: !this.shouldTrade(),
    };
  }

  /**
   * Clear all state back to initial values.
   */
  reset(): void {
    this.recentTrades = [];
    this.consecutiveLosses = 0;
    this.lastThrottleUpdate = 0;
  }

  /**
   * Calculate win rate from recent trades.
   * Returns a value between 0.0 and 1.0.
   */
  private calculateWinRate(): number {
    if (this.recentTrades.length === 0) return 0;

    const wins = this.recentTrades.filter(t => t.pnl >= 0).length;
    return wins / this.recentTrades.length;
  }
}
