import { getLogger } from '../utils/logger';
import { getConfig, RiskManagementConfig } from '../config';
import { Position, TradeSignal, Candle } from '../utils/types';
import { getOpenPositions, getTradesToday } from '../data/database';
import { atr, lastValid } from '../data/indicators';
import type { IDatabase } from '../data/db/interface';

/**
 * Persisted circuit breaker state for database storage.
 */
export interface CircuitBreakerState {
  consecutiveFailures: number;
  recentLosses: { timestamp: number; loss: number }[];
  active: boolean;
  activeUntil: number;
}

/**
 * Extended risk state for persistence (includes circuit breaker state).
 */
export interface ExtendedRiskState {
  lastTradeTime: Record<string, number>;
  tradeCountPerHour: Record<string, number[]>;
  peakPortfolioValue: number;
  circuitBreaker: CircuitBreakerState;
}

/**
 * Unified Risk Manager combining basic risk management with:
 * - ATR-based position sizing
 * - Correlation limits (same-sector asset exposure caps)
 * - Graduated circuit breaker (consecutive failures, time-window losses)
 * - Database persistence for risk state
 */
export class RiskManager {
  private config: RiskManagementConfig;
  private logger = getLogger();
  private lastTradeTime: Map<string, number> = new Map();
  private tradeCountPerHour: Map<string, number[]> = new Map();
  private peakPortfolioValue: number = 0;

  // Circuit breaker state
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

  // Optional database for persistence
  private db: IDatabase | null = null;

  constructor(config?: RiskManagementConfig, db?: IDatabase) {
    this.config = config ?? getConfig().riskManagement;
    if (db) {
      this.db = db;
    }
  }

  /**
   * Set the database instance for state persistence.
   */
  setDatabase(db: IDatabase): void {
    this.db = db;
  }

  /**
   * Load risk state from the database.
   * Restores circuit breaker state, peak portfolio value, trade timestamps, etc.
   */
  async loadState(): Promise<void> {
    if (!this.db) return;

    try {
      const state = this.db.loadRiskState();
      if (!state) return;

      // Restore basic state
      this.peakPortfolioValue = state.peakPortfolioValue ?? 0;

      for (const [pair, ts] of Object.entries(state.lastTradeTime ?? {})) {
        this.lastTradeTime.set(pair, ts);
      }
      for (const [pair, trades] of Object.entries(state.tradeCountPerHour ?? {})) {
        this.tradeCountPerHour.set(pair, trades);
      }

      // Restore circuit breaker state from extended data
      const extended = state as unknown as ExtendedRiskState;
      if (extended.circuitBreaker) {
        const cb = extended.circuitBreaker;
        this.consecutiveFailures = cb.consecutiveFailures ?? 0;
        this.recentLosses = cb.recentLosses ?? [];
        this.circuitBreakerActive = cb.active ?? false;
        this.circuitBreakerUntil = cb.activeUntil ?? 0;

        // If the circuit breaker has expired, reset it
        if (this.circuitBreakerActive && Date.now() >= this.circuitBreakerUntil) {
          this.circuitBreakerActive = false;
          this.consecutiveFailures = 0;
          this.recentLosses = [];
        }
      }

      this.logger.info('Risk state loaded from database');
    } catch (err) {
      this.logger.error(`Failed to load risk state: ${err}`);
    }
  }

  /**
   * Save current risk state to the database.
   */
  async saveState(): Promise<void> {
    if (!this.db) return;

    try {
      const lastTradeTime: Record<string, number> = {};
      for (const [pair, ts] of this.lastTradeTime) {
        lastTradeTime[pair] = ts;
      }
      const tradeCountPerHour: Record<string, number[]> = {};
      for (const [pair, trades] of this.tradeCountPerHour) {
        tradeCountPerHour[pair] = trades;
      }

      const state: ExtendedRiskState = {
        lastTradeTime,
        tradeCountPerHour,
        peakPortfolioValue: this.peakPortfolioValue,
        circuitBreaker: {
          consecutiveFailures: this.consecutiveFailures,
          recentLosses: this.recentLosses,
          active: this.circuitBreakerActive,
          activeUntil: this.circuitBreakerUntil,
        },
      };

      // The RiskState interface in db/interface.ts accepts the base shape;
      // we store the full extended state (JSON-serializable) via the same method.
      this.db.saveRiskState(state as any);
      this.logger.debug('Risk state saved to database');
    } catch (err) {
      this.logger.error(`Failed to save risk state: ${err}`);
    }
  }

  /**
   * Check if trading is allowed for a given signal.
   */
  canTrade(signal: TradeSignal, portfolioValue: number, cashBalance: number): {
    allowed: boolean;
    reason: string;
  } {
    // 0. Circuit breaker check
    const cb = this.checkCircuitBreaker();
    if (cb.active) {
      return { allowed: false, reason: cb.reason };
    }

    // 1. Cooldown check
    const lastTrade = this.lastTradeTime.get(signal.pair);
    if (lastTrade) {
      const elapsed = (Date.now() - lastTrade) / 60000;
      if (elapsed < this.config.cooldownMinutes) {
        return {
          allowed: false,
          reason: `Cooldown: only ${elapsed.toFixed(1)} min since last trade (need ${this.config.cooldownMinutes} min)`,
        };
      }
    }

    // 2. Trades per hour limit
    const hourTrades = this.getTradesInLastHour(signal.pair);
    if (hourTrades >= this.config.maxTradesPerHour) {
      return {
        allowed: false,
        reason: `Hourly trade limit reached: ${hourTrades}/${this.config.maxTradesPerHour}`,
      };
    }

    // 3. Daily max loss check
    const dailyPnlPercent = this.getDailyPnlPercent(portfolioValue);
    if (dailyPnlPercent <= -this.config.maxDailyLoss) {
      return {
        allowed: false,
        reason: `Daily loss limit reached: ${dailyPnlPercent.toFixed(2)}% (limit: -${this.config.maxDailyLoss}%)`,
      };
    }

    // 4. Max drawdown check
    if (this.peakPortfolioValue > 0) {
      const drawdown = ((this.peakPortfolioValue - portfolioValue) / this.peakPortfolioValue) * 100;
      if (drawdown >= this.config.maxDrawdown) {
        return {
          allowed: false,
          reason: `Max drawdown reached: ${drawdown.toFixed(2)}% (limit: ${this.config.maxDrawdown}%)`,
        };
      }
    }

    // 5. BUY-specific checks
    if (signal.signal === 'BUY') {
      const positions = getOpenPositions();
      const totalExposure = positions.reduce((sum, p) => sum + p.valueUSD, 0);
      const exposurePercent = portfolioValue > 0 ? (totalExposure / portfolioValue) * 100 : 0;

      if (exposurePercent >= this.config.maxTotalExposure) {
        return {
          allowed: false,
          reason: `Total exposure limit reached: ${exposurePercent.toFixed(1)}% (limit: ${this.config.maxTotalExposure}%)`,
        };
      }

      // Correlation check
      const corrCheck = this.checkCorrelatedExposure(signal.pair, positions, portfolioValue);
      if (!corrCheck.allowed) {
        return { allowed: false, reason: corrCheck.reason };
      }

      const maxPositionValue = portfolioValue * (this.config.maxPositionPercent / 100);
      const existingPosition = positions.find(p => p.pair === signal.pair);
      const currentPositionValue = existingPosition ? existingPosition.valueUSD : 0;
      const availableForPosition = maxPositionValue - currentPositionValue;

      if (availableForPosition <= 0) {
        return {
          allowed: false,
          reason: `Position full: ${signal.pair} current $${currentPositionValue.toFixed(2)} (limit: $${maxPositionValue.toFixed(2)})`,
        };
      }

      if (cashBalance <= 0) {
        return { allowed: false, reason: 'Insufficient cash balance' };
      }
    }

    return { allowed: true, reason: 'OK' };
  }

  /**
   * Calculate position size using simplified Half-Kelly Criterion.
   */
  calculatePositionSize(signal: TradeSignal, portfolioValue: number, cashBalance: number): number {
    const maxPositionValue = portfolioValue * (this.config.maxPositionPercent / 100);
    const kellyFraction = signal.strength * 0.5; // Half-Kelly
    let positionValue = maxPositionValue * kellyFraction;

    positionValue = Math.min(positionValue, cashBalance * 0.95);
    positionValue = Math.max(positionValue, 10);

    return positionValue;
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
      return this.calculatePositionSize(signal, portfolioValue, cashBalance);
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

  calculateStopLoss(entryPrice: number, side: 'LONG' | 'SHORT'): number {
    if (side === 'LONG') {
      return entryPrice * (1 - this.config.stopLossPercent / 100);
    }
    return entryPrice * (1 + this.config.stopLossPercent / 100);
  }

  calculateTakeProfit(entryPrice: number, side: 'LONG' | 'SHORT'): number {
    if (side === 'LONG') {
      return entryPrice * (1 + this.config.takeProfitPercent / 100);
    }
    return entryPrice * (1 - this.config.takeProfitPercent / 100);
  }

  /**
   * Check position risk: stop loss, take profit, trailing stop (supports LONG and SHORT).
   */
  checkPositionRisk(position: Position, currentPrice: number): {
    action: 'CLOSE' | 'UPDATE' | 'HOLD';
    reason: string;
    newTrailingStop?: number;
  } {
    if (position.entryPrice <= 0) {
      return { action: 'HOLD', reason: '' };
    }

    const isLong = position.side === 'LONG';

    // Calculate P&L percent (LONG: up = profit, SHORT: down = profit)
    const pnlPercent = isLong
      ? ((currentPrice - position.entryPrice) / position.entryPrice) * 100
      : ((position.entryPrice - currentPrice) / position.entryPrice) * 100;

    // Emergency stop loss
    if (-pnlPercent >= this.config.emergencyStopLoss) {
      return { action: 'CLOSE', reason: `Emergency stop loss: loss ${(-pnlPercent).toFixed(2)}%` };
    }

    // Stop loss
    if (isLong && currentPrice <= position.stopLoss && position.stopLoss > 0) {
      return { action: 'CLOSE', reason: `Stop loss triggered: $${currentPrice.toFixed(2)} <= $${position.stopLoss.toFixed(2)}` };
    }
    if (!isLong && currentPrice >= position.stopLoss && position.stopLoss > 0) {
      return { action: 'CLOSE', reason: `Stop loss triggered: $${currentPrice.toFixed(2)} >= $${position.stopLoss.toFixed(2)}` };
    }

    // Take profit
    if (isLong && position.takeProfit > 0 && currentPrice >= position.takeProfit) {
      return { action: 'CLOSE', reason: `Take profit triggered: $${currentPrice.toFixed(2)} >= $${position.takeProfit.toFixed(2)}` };
    }
    if (!isLong && position.takeProfit > 0 && currentPrice <= position.takeProfit) {
      return { action: 'CLOSE', reason: `Take profit triggered: $${currentPrice.toFixed(2)} <= $${position.takeProfit.toFixed(2)}` };
    }

    // Trailing stop update (LONG: raise on new high; SHORT: lower on new low)
    if (isLong && currentPrice > position.highestPrice) {
      const newTrailingStop = currentPrice * (1 - this.config.trailingStopPercent / 100);
      if (newTrailingStop > position.trailingStop) {
        return {
          action: 'UPDATE',
          reason: `Trailing stop raised: $${position.trailingStop.toFixed(2)} -> $${newTrailingStop.toFixed(2)}`,
          newTrailingStop,
        };
      }
    }
    if (!isLong && (position.highestPrice <= 0 || currentPrice < position.highestPrice)) {
      // For SHORT, "highestPrice" tracks lowest price (best for short)
      const newTrailingStop = currentPrice * (1 + this.config.trailingStopPercent / 100);
      if (position.trailingStop <= 0 || newTrailingStop < position.trailingStop) {
        return {
          action: 'UPDATE',
          reason: `Trailing stop lowered: $${position.trailingStop.toFixed(2)} -> $${newTrailingStop.toFixed(2)}`,
          newTrailingStop,
        };
      }
    }

    // Trailing stop trigger
    if (isLong && position.trailingStop > 0 && currentPrice <= position.trailingStop) {
      return { action: 'CLOSE', reason: `Trailing stop triggered: $${currentPrice.toFixed(2)} <= $${position.trailingStop.toFixed(2)}` };
    }
    if (!isLong && position.trailingStop > 0 && currentPrice >= position.trailingStop) {
      return { action: 'CLOSE', reason: `Trailing stop triggered: $${currentPrice.toFixed(2)} >= $${position.trailingStop.toFixed(2)}` };
    }

    return { action: 'HOLD', reason: '' };
  }

  recordTrade(pair: string): void {
    this.lastTradeTime.set(pair, Date.now());
    if (!this.tradeCountPerHour.has(pair)) {
      this.tradeCountPerHour.set(pair, []);
    }
    this.tradeCountPerHour.get(pair)!.push(Date.now());
    this.autoSave();
  }

  updatePeakValue(portfolioValue: number): void {
    if (portfolioValue > this.peakPortfolioValue) {
      this.peakPortfolioValue = portfolioValue;
    }
  }

  getCurrentDrawdown(portfolioValue: number): number {
    if (this.peakPortfolioValue <= 0) return 0;
    return ((this.peakPortfolioValue - portfolioValue) / this.peakPortfolioValue) * 100;
  }

  // ---- Correlation Limits ----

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
   * Set custom correlation groups (for dynamic configuration).
   */
  setCorrelationGroups(groups: Map<string, string[]>): void {
    this.correlationGroups = groups;
  }

  // ---- Circuit Breaker ----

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
    this.autoSave();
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
    this.autoSave();
  }

  /**
   * Record a successful trade (resets failure counter).
   */
  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.autoSave();
  }

  /**
   * Get the current circuit breaker state (for inspection / testing).
   */
  getCircuitBreakerState(): CircuitBreakerState {
    return {
      consecutiveFailures: this.consecutiveFailures,
      recentLosses: [...this.recentLosses],
      active: this.circuitBreakerActive,
      activeUntil: this.circuitBreakerUntil,
    };
  }

  private activateCircuitBreaker(durationMs: number): void {
    this.circuitBreakerActive = true;
    this.circuitBreakerUntil = Date.now() + durationMs;
  }

  /**
   * Auto-save state to database if db is set.
   * Fire-and-forget: errors are logged but not propagated.
   */
  private autoSave(): void {
    if (!this.db) return;
    this.saveState().catch((err) => {
      this.logger.error(`Auto-save risk state failed: ${err}`);
    });
  }

  private getTradesInLastHour(pair: string): number {
    const trades = this.tradeCountPerHour.get(pair) || [];
    const oneHourAgo = Date.now() - 3600000;
    const recentTrades = trades.filter(t => t >= oneHourAgo);
    this.tradeCountPerHour.set(pair, recentTrades);
    return recentTrades.length;
  }

  private getDailyPnlPercent(currentValue: number): number {
    const todayTrades = getTradesToday();
    if (todayTrades.length === 0) return 0;

    let dailyPnl = 0;
    for (const trade of todayTrades) {
      if (trade.side === 'SELL') {
        dailyPnl += trade.valueUSD;
      } else {
        dailyPnl -= trade.valueUSD;
      }
    }
    return currentValue > 0 ? (dailyPnl / currentValue) * 100 : 0;
  }
}
