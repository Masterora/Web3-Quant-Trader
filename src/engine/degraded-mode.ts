/**
 * Degraded Mode Manager
 *
 * Tracks infrastructure failures (price feeds, exchange connectivity,
 * database) and enters degraded mode when failure thresholds are
 * exceeded. In degraded mode, new position opening is blocked while
 * position closing may still be attempted.
 */

import type { EventBus } from '../core/event-bus';

export enum DegradedReason {
  PRICE_FEED_FAILURE = 'PRICE_FEED_FAILURE',
  EXCHANGE_UNREACHABLE = 'EXCHANGE_UNREACHABLE',
  DATABASE_FAILURE = 'DATABASE_FAILURE',
}

export interface DegradedState {
  reason: DegradedReason;
  exchange?: string;
  failureCount: number;
  firstFailureAt: number;
  lastFailureAt: number;
  active: boolean;
}

export interface DegradedModeConfig {
  /** Number of price feed failures before degraded mode (default: 3) */
  priceFeedFailureThreshold?: number;
  /** Number of exchange failures before degraded mode (default: 3) */
  exchangeFailureThreshold?: number;
  /** Number of database failures before degraded mode (default: 5) */
  databaseFailureThreshold?: number;
}

export class DegradedModeManager {
  private states: Map<string, DegradedState> = new Map();
  private eventBus?: EventBus;

  private readonly priceFeedFailureThreshold: number;
  private readonly exchangeFailureThreshold: number;
  private readonly databaseFailureThreshold: number;

  constructor(config?: DegradedModeConfig, eventBus?: EventBus) {
    this.priceFeedFailureThreshold = config?.priceFeedFailureThreshold ?? 3;
    this.exchangeFailureThreshold = config?.exchangeFailureThreshold ?? 3;
    this.databaseFailureThreshold = config?.databaseFailureThreshold ?? 5;
    this.eventBus = eventBus;
  }

  /**
   * Record an infrastructure failure. Once the failure count for a
   * given reason (and optional exchange) crosses its threshold,
   * degraded mode becomes active.
   */
  recordFailure(reason: DegradedReason, exchange?: string): void {
    const key = this.makeKey(reason, exchange);
    const existing = this.states.get(key);
    const now = Date.now();

    if (existing) {
      existing.failureCount++;
      existing.lastFailureAt = now;
    } else {
      this.states.set(key, {
        reason,
        exchange,
        failureCount: 1,
        firstFailureAt: now,
        lastFailureAt: now,
        active: false,
      });
    }

    const state = this.states.get(key)!;
    const threshold = this.getThreshold(reason);

    if (!state.active && state.failureCount >= threshold) {
      state.active = true;
      if (this.eventBus) {
        this.eventBus.emit('DEGRADED_MODE_ENTERED', {
          reason,
          exchange,
          failureCount: state.failureCount,
        });
      }
    }
  }

  /**
   * Record a recovery for a given reason (and optional exchange).
   * Resets the failure state and emits a recovery event if it was active.
   */
  recordRecovery(reason: DegradedReason, exchange?: string): void {
    const key = this.makeKey(reason, exchange);
    const state = this.states.get(key);

    if (state?.active && this.eventBus) {
      this.eventBus.emit('DEGRADED_MODE_EXITED', {
        reason,
        exchange,
      });
    }

    this.states.delete(key);
  }

  /**
   * Check whether degraded mode is active.
   * - No arguments: returns true if ANY degradation is active.
   * - With reason (and optional exchange): checks that specific state.
   */
  isActive(reason?: DegradedReason, exchange?: string): boolean {
    if (reason === undefined) {
      for (const state of this.states.values()) {
        if (state.active) return true;
      }
      return false;
    }

    const key = this.makeKey(reason, exchange);
    const state = this.states.get(key);
    return state?.active ?? false;
  }

  /**
   * Check whether a new position can be opened on the given exchange.
   * Returns false if the price feed or exchange is degraded for that exchange.
   */
  canOpenPosition(exchange?: string): boolean {
    // Check general (non-exchange-specific) states
    if (this.isActiveForExchange(DegradedReason.PRICE_FEED_FAILURE, exchange)) {
      return false;
    }
    if (this.isActiveForExchange(DegradedReason.EXCHANGE_UNREACHABLE, exchange)) {
      return false;
    }
    return true;
  }

  /**
   * Check whether an existing position can be closed on the given exchange.
   * Returns true unless the exchange itself is unreachable.
   */
  canClosePosition(exchange?: string): boolean {
    if (this.isActiveForExchange(DegradedReason.EXCHANGE_UNREACHABLE, exchange)) {
      return false;
    }
    return true;
  }

  /**
   * Return all currently active degraded states.
   */
  getActiveStates(): DegradedState[] {
    const result: DegradedState[] = [];
    for (const state of this.states.values()) {
      if (state.active) {
        result.push({ ...state });
      }
    }
    return result;
  }

  /**
   * Get the state for a specific reason and optional exchange.
   */
  getState(reason: DegradedReason, exchange?: string): DegradedState | undefined {
    const key = this.makeKey(reason, exchange);
    const state = this.states.get(key);
    return state ? { ...state } : undefined;
  }

  /**
   * Clear all degraded states.
   */
  clearAll(): void {
    this.states.clear();
  }

  /**
   * Build a map key from reason + optional exchange.
   */
  private makeKey(reason: DegradedReason, exchange?: string): string {
    return exchange ? `${reason}:${exchange}` : reason;
  }

  /**
   * Get the failure threshold for a given reason.
   */
  private getThreshold(reason: DegradedReason): number {
    switch (reason) {
      case DegradedReason.PRICE_FEED_FAILURE:
        return this.priceFeedFailureThreshold;
      case DegradedReason.EXCHANGE_UNREACHABLE:
        return this.exchangeFailureThreshold;
      case DegradedReason.DATABASE_FAILURE:
        return this.databaseFailureThreshold;
      default:
        return 3;
    }
  }

  /**
   * Check if a degradation reason is active for a specific exchange.
   * Checks both the exchange-specific key and the general (no-exchange) key.
   */
  private isActiveForExchange(reason: DegradedReason, exchange?: string): boolean {
    // Check general (no-exchange) state
    const generalKey = this.makeKey(reason);
    const generalState = this.states.get(generalKey);
    if (generalState?.active) return true;

    // Check exchange-specific state
    if (exchange) {
      const exchangeKey = this.makeKey(reason, exchange);
      const exchangeState = this.states.get(exchangeKey);
      if (exchangeState?.active) return true;
    }

    return false;
  }
}
