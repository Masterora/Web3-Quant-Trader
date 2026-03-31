import { IAlphaFactor, FactorCategory, FactorInput, FactorResult } from './factor';
import { clamp } from './math-utils';

/**
 * Configuration for the signal aggregator.
 */
export interface AggregatorConfig {
  /** Factor name → weight. Defaults to equal weight for all factors. */
  weights?: Record<string, number>;
  /** If factors disagree beyond this threshold, return HOLD. Default: 0.5 */
  conflictThreshold?: number;
  /** Minimum absolute composite value to generate BUY/SELL. Default: 0.3 */
  signalThreshold?: number;
  /** Signal decay half-life in milliseconds. Default: 300000 (5 min) */
  decayHalfLifeMs?: number;
}

export interface AggregateResult {
  signal: 'BUY' | 'SELL' | 'HOLD';
  strength: number;
  factors: FactorResult[];
}

/**
 * Aggregates multiple alpha factor signals into a single trading signal.
 *
 * Supports weighted averaging, conflict detection, signal decay,
 * and configurable thresholds.
 */
export class SignalAggregator {
  private factors: IAlphaFactor[] = [];
  private lastSignalValue: number = 0;
  private lastSignalTime: number = 0;
  private config: Required<AggregatorConfig>;

  constructor(config?: AggregatorConfig) {
    this.config = {
      weights: config?.weights ?? {},
      conflictThreshold: config?.conflictThreshold ?? 0.5,
      signalThreshold: config?.signalThreshold ?? 0.3,
      decayHalfLifeMs: config?.decayHalfLifeMs ?? 300000,
    };
  }

  /**
   * Register an alpha factor with the aggregator.
   */
  registerFactor(factor: IAlphaFactor): void {
    // Replace existing factor with the same name
    this.factors = this.factors.filter(f => f.name !== factor.name);
    this.factors.push(factor);
  }

  /**
   * Remove a factor by name.
   */
  removeFactor(name: string): void {
    this.factors = this.factors.filter(f => f.name !== name);
  }

  /**
   * Get all registered factors.
   */
  getFactors(): IAlphaFactor[] {
    return [...this.factors];
  }

  /**
   * Aggregate all factor signals into a single trading signal.
   */
  aggregate(data: FactorInput): AggregateResult {
    if (this.factors.length === 0) {
      return { signal: 'HOLD', strength: 0, factors: [] };
    }

    // 1. Compute each factor
    const results: FactorResult[] = this.factors.map(factor => {
      const value = clamp(factor.compute(data), -1, 1);
      return {
        name: factor.name,
        category: factor.category,
        value,
        confidence: Math.abs(value),
      };
    });

    // 2. Check for conflict
    if (this.hasConflict(results)) {
      return { signal: 'HOLD', strength: 0, factors: results };
    }

    // 3. Compute weighted average
    let totalWeight = 0;
    let weightedSum = 0;

    for (const result of results) {
      const weight = this.config.weights[result.name] ?? 1;
      weightedSum += result.value * weight;
      totalWeight += weight;
    }

    let composite = totalWeight > 0 ? weightedSum / totalWeight : 0;

    // 4. Apply signal decay: blend with previous signal
    if (this.lastSignalTime > 0 && this.config.decayHalfLifeMs > 0) {
      const elapsed = data.timestamp - this.lastSignalTime;
      if (elapsed >= 0) {
        // Decay factor: how much of the old signal to retain
        const decayFactor = Math.pow(0.5, elapsed / this.config.decayHalfLifeMs);
        composite = composite * (1 - decayFactor) + this.lastSignalValue * decayFactor;
      }
    }

    // Update state
    this.lastSignalValue = composite;
    this.lastSignalTime = data.timestamp;

    composite = clamp(composite, -1, 1);

    // 5. Determine signal
    const absComposite = Math.abs(composite);
    if (absComposite >= this.config.signalThreshold) {
      return {
        signal: composite > 0 ? 'BUY' : 'SELL',
        strength: absComposite,
        factors: results,
      };
    }

    return { signal: 'HOLD', strength: absComposite, factors: results };
  }

  /**
   * Check if factors have significant disagreement.
   * Returns true if some factors are strongly positive (> threshold)
   * while others are strongly negative (< -threshold).
   */
  hasConflict(results: FactorResult[]): boolean {
    const threshold = this.config.conflictThreshold;
    let hasStrongPositive = false;
    let hasStrongNegative = false;

    for (const result of results) {
      if (result.value > threshold) hasStrongPositive = true;
      if (result.value < -threshold) hasStrongNegative = true;
    }

    return hasStrongPositive && hasStrongNegative;
  }

  /**
   * Get the last computed signal value and timestamp.
   */
  getLastSignal(): { value: number; timestamp: number } {
    return { value: this.lastSignalValue, timestamp: this.lastSignalTime };
  }
}
