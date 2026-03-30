import { getLogger } from '../utils/logger';
import type { Position, TradeSignal } from '../utils/types';
import type { RiskManagementConfig } from '../config/schema';
import { getConfig } from '../config';
import { atr, lastValid } from '../data/indicators';
import type { Candle } from '../utils/types';

/**
 * Enhanced risk management with ATR-based sizing, correlation limits,
 * and circuit breaker.
 */
export class EnhancedRiskManager {
  private config: RiskManagementConfig;
  private logger = getLogger();
  private consecutiveFailures = 0;
  private recentLosses: { timestamp: number; loss: number }[] = [];
  private circuitBreakerActive = false;
  private circuitBreakerUntil = 0;

  // Correlation groups: pairs that move together share exposure limits
  private correlationGroups: Map<string, string[]> = new Map([
    ['ETH', ['WETH/USDC', 'WETH/USDT', 'WETH/DAI']],
    ['BTC', ['WBTC/USDC', 'WBTC/USDT']],
    ['BNB', ['WBNB/USDT', 'WBNB/BUSD']],
  ]);

  constructor(config?: RiskManagementConfig) {
    this.config = config ?? getConfig().riskManagement;
  }

  /**
   * ATR-based position sizing: scales inversely with volatility.
   * Risks a fixed % of portfolio per trade, sized by ATR.
   */
  calculatePositionSizeATR(
    signal: TradeSignal,
    candles: Candle[],
    portfolioValue: number,
    cashBalance: number,
  ): number {
    const atrValues = atr(candles, 14);
    const currentATR = lastValid(atrValues);

    if (isNaN(currentATR) || currentATR <= 0) {
      // Fallback to standard Kelly sizing
      return this.calculatePositionSizeKelly(signal, portfolioValue, cashBalance);
    }

    // Risk 1% of portfolio per trade
    const riskPerTrade = portfolioValue * 0.01;
    // Position size = risk / ATR (in price units)
    const atrBasedAmount = riskPerTrade / currentATR;
    const positionValue = atrBasedAmount * signal.price;

    // Apply Kelly fraction as confidence multiplier
    const kellyFraction = signal.strength * 0.5;
    const adjustedValue = positionValue * kellyFraction;

    // Clamp to limits
    const maxPositionValue = portfolioValue * (this.config.maxPositionPercent / 100);
    return Math.min(adjustedValue, maxPositionValue, cashBalance * 0.95);
  }

  /**
   * Standard Half-Kelly position sizing.
   */
  calculatePositionSizeKelly(
    signal: TradeSignal,
    portfolioValue: number,
    cashBalance: number,
  ): number {
    const maxPositionValue = portfolioValue * (this.config.maxPositionPercent / 100);
    const kellyFraction = signal.strength * 0.5;
    let positionValue = maxPositionValue * kellyFraction;
    positionValue = Math.min(positionValue, cashBalance * 0.95);
    positionValue = Math.max(positionValue, 10);
    return positionValue;
  }

  /**
   * Check correlated exposure. Sums up all positions in the same correlation group.
   */
  checkCorrelatedExposure(
    pair: string,
    positions: Position[],
    portfolioValue: number,
  ): { allowed: boolean; reason: string; currentExposure: number } {
    // Find which group this pair belongs to
    let groupPairs: string[] = [pair];
    for (const [, group] of this.correlationGroups) {
      if (group.includes(pair)) {
        groupPairs = group;
        break;
      }
    }

    // Sum exposure across all correlated pairs
    const correlatedExposure = positions
      .filter(p => groupPairs.includes(p.pair))
      .reduce((sum, p) => sum + p.valueUSD, 0);

    const exposurePercent = portfolioValue > 0 ? (correlatedExposure / portfolioValue) * 100 : 0;
    const maxCorrelatedExposure = this.config.maxPositionPercent * 1.5; // 1.5x single position limit for group

    if (exposurePercent >= maxCorrelatedExposure) {
      return {
        allowed: false,
        reason: `Correlated exposure limit: ${exposurePercent.toFixed(1)}% across ${groupPairs.join(', ')} (limit: ${maxCorrelatedExposure.toFixed(1)}%)`,
        currentExposure: exposurePercent,
      };
    }

    return { allowed: true, reason: 'OK', currentExposure: exposurePercent };
  }

  /**
   * Circuit breaker: halts trading after consecutive failures or rapid losses.
   */
  checkCircuitBreaker(): { active: boolean; reason: string; resumeAt?: number } {
    if (this.circuitBreakerActive) {
      if (Date.now() < this.circuitBreakerUntil) {
        return {
          active: true,
          reason: `Circuit breaker active until ${new Date(this.circuitBreakerUntil).toISOString()}`,
          resumeAt: this.circuitBreakerUntil,
        };
      }
      // Reset
      this.circuitBreakerActive = false;
      this.consecutiveFailures = 0;
      this.recentLosses = [];
      this.logger.info('Circuit breaker reset');
    }

    return { active: false, reason: 'OK' };
  }

  /**
   * Record a trade failure (for circuit breaker).
   */
  recordFailure(): void {
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= 5) {
      this.activateCircuitBreaker(15 * 60 * 1000); // 15 min cooldown
      this.logger.warn(`Circuit breaker activated: ${this.consecutiveFailures} consecutive failures`);
    }
  }

  /**
   * Record a loss (for circuit breaker).
   */
  recordLoss(amount: number): void {
    this.consecutiveFailures = 0; // reset failure counter on successful trade
    this.recentLosses.push({ timestamp: Date.now(), loss: amount });

    // Clean old losses (last hour)
    const oneHourAgo = Date.now() - 3600000;
    this.recentLosses = this.recentLosses.filter(l => l.timestamp >= oneHourAgo);

    // Check rapid loss (more than 3 losses in 10 minutes)
    const tenMinAgo = Date.now() - 600000;
    const rapidLosses = this.recentLosses.filter(l => l.timestamp >= tenMinAgo);
    if (rapidLosses.length >= 3) {
      this.activateCircuitBreaker(30 * 60 * 1000); // 30 min cooldown
      this.logger.warn(`Circuit breaker activated: ${rapidLosses.length} losses in 10 minutes`);
    }
  }

  /**
   * Record a successful trade (resets failure counter).
   */
  recordSuccess(): void {
    this.consecutiveFailures = 0;
  }

  private activateCircuitBreaker(durationMs: number): void {
    this.circuitBreakerActive = true;
    this.circuitBreakerUntil = Date.now() + durationMs;
  }
}
