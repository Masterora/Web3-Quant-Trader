/**
 * LiquidationMonitor — tracks and analyzes liquidation events across DeFi protocols.
 * Computes liquidation pressure metrics for risk assessment.
 */
import { LiquidationEvent, LiquidationPressure } from './onchain-types';

export class LiquidationMonitor {
  private liquidations: LiquidationEvent[] = [];
  private maxBufferSize: number;

  constructor(config?: { maxBufferSize?: number }) {
    this.maxBufferSize = config?.maxBufferSize ?? 500;
  }

  /**
   * Record a liquidation event. Enforces buffer max size by evicting oldest.
   */
  recordLiquidation(event: LiquidationEvent): void {
    this.liquidations.push(event);
    if (this.liquidations.length > this.maxBufferSize) {
      this.liquidations.splice(0, this.liquidations.length - this.maxBufferSize);
    }
  }

  /**
   * Get recent liquidation events within a time window (default 5 minutes).
   */
  getRecentLiquidations(windowMs: number = 300_000): LiquidationEvent[] {
    const cutoff = Date.now() - windowMs;
    return this.liquidations.filter((e) => e.timestamp >= cutoff);
  }

  /**
   * Get liquidation pressure for a specific token (as collateral or debt).
   * Pressure is normalized 0-1 based on total USD value in the window.
   */
  getLiquidationPressure(token: string, windowMs: number = 300_000): LiquidationPressure {
    const cutoff = Date.now() - windowMs;
    const relevant = this.liquidations.filter(
      (e) =>
        e.timestamp >= cutoff &&
        (e.collateralToken === token || e.debtToken === token),
    );

    const totalValueUSD = relevant.reduce((sum, e) => sum + e.valueUSD, 0);
    // Normalize: $1M in liquidations within window = pressure 1.0
    const pressure = Math.min(1, totalValueUSD / 1_000_000);

    return {
      token,
      pressure,
      recentCount: relevant.length,
      totalValueUSD,
      windowMs,
    };
  }

  /**
   * Get top liquidated tokens sorted by pressure descending.
   */
  getTopLiquidatedTokens(count: number = 10, windowMs: number = 300_000): LiquidationPressure[] {
    const cutoff = Date.now() - windowMs;
    const recent = this.liquidations.filter((e) => e.timestamp >= cutoff);

    // Collect unique tokens (from both collateral and debt sides)
    const tokenSet = new Set<string>();
    for (const e of recent) {
      tokenSet.add(e.collateralToken);
      tokenSet.add(e.debtToken);
    }

    const pressures: LiquidationPressure[] = [];
    const tokens = Array.from(tokenSet);
    for (let i = 0; i < tokens.length; i++) {
      pressures.push(this.getLiquidationPressure(tokens[i], windowMs));
    }

    // Sort by pressure descending
    pressures.sort((a, b) => b.pressure - a.pressure);

    return pressures.slice(0, count);
  }

  /**
   * Filter liquidations by protocol name.
   */
  getLiquidationsByProtocol(protocol: string): LiquidationEvent[] {
    return this.liquidations.filter((e) => e.protocol === protocol);
  }

  /**
   * Sum of valueUSD for liquidations within a time window.
   */
  getTotalLiquidationValue(windowMs: number = 300_000): number {
    const cutoff = Date.now() - windowMs;
    return this.liquidations
      .filter((e) => e.timestamp >= cutoff)
      .reduce((sum, e) => sum + e.valueUSD, 0);
  }

  /**
   * Clear all stored liquidation events.
   */
  clear(): void {
    this.liquidations = [];
  }
}
