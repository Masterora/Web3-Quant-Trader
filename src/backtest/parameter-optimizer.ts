import { getLogger } from '../utils/logger';
import { BacktestEngine, BacktestConfig, BacktestMetrics, BacktestResult } from './backtest-engine';
import type { BaseStrategy } from '../strategies/base-strategy';
import type { Candle } from '../utils/types';

// ---- Interfaces ----

export interface ParameterRange {
  name: string;
  values: number[];
}

export interface OptimizerConfig {
  strategy: string;
  pair: string;
  days: number;
  initialCapital: number;
  parameters: ParameterRange[];
  objective: 'sharpe' | 'totalReturn' | 'profitFactor';
}

export interface OptimizationResultEntry {
  params: Record<string, number>;
  score: number;
  metrics: BacktestMetrics;
}

export interface OptimizationResult {
  bestParams: Record<string, number>;
  bestScore: number;
  totalCombinations: number;
  results: OptimizationResultEntry[];
}

/**
 * Generate all combinations from a list of parameter ranges.
 * Each ParameterRange has a name and an array of possible values.
 * Returns an array of maps: paramName -> value.
 */
export function generateCombinations(parameters: ParameterRange[]): Record<string, number>[] {
  if (parameters.length === 0) return [{}];

  const combinations: Record<string, number>[] = [];

  function recurse(index: number, current: Record<string, number>): void {
    if (index === parameters.length) {
      combinations.push({ ...current });
      return;
    }

    const param = parameters[index];
    for (const value of param.values) {
      current[param.name] = value;
      recurse(index + 1, current);
    }
    delete current[param.name];
  }

  recurse(0, {});
  return combinations;
}

/**
 * Extract score from BacktestMetrics based on objective type.
 */
export function extractScore(metrics: BacktestMetrics, objective: OptimizerConfig['objective']): number {
  switch (objective) {
    case 'sharpe':
      return metrics.sharpeRatio;
    case 'totalReturn':
      return metrics.totalReturnPercent;
    case 'profitFactor':
      return metrics.profitFactor;
    default:
      return metrics.sharpeRatio;
  }
}

/**
 * Parameter Optimizer - Grid Search
 *
 * Generates all parameter combinations from configured ranges,
 * runs a backtest for each combination, and returns results sorted
 * by the chosen objective function.
 *
 * The `applyParams` callback is called before each backtest to allow
 * the caller to apply the parameter combination to the strategy instance.
 */
export class ParameterOptimizer {
  private logger = getLogger();
  private backtestEngine: BacktestEngine;

  constructor(backtestEngine?: BacktestEngine) {
    this.backtestEngine = backtestEngine ?? new BacktestEngine();
  }

  async run(
    candles: Candle[],
    strategy: BaseStrategy,
    config: OptimizerConfig,
    applyParams?: (strategy: BaseStrategy, params: Record<string, number>) => void,
  ): Promise<OptimizationResult> {
    const combinations = generateCombinations(config.parameters);
    const totalCombinations = combinations.length;

    this.logger.info(
      `Optimizer: ${totalCombinations} combinations, objective=${config.objective}, strategy=${config.strategy}`,
    );

    if (candles.length === 0 || totalCombinations === 0) {
      return {
        bestParams: {},
        bestScore: 0,
        totalCombinations,
        results: [],
      };
    }

    const candleMap = new Map<string, Candle[]>([[config.pair, candles]]);
    const backtestConfig: BacktestConfig = {
      startDate: candles[0].timestamp,
      endDate: candles[candles.length - 1].timestamp,
      initialCapital: config.initialCapital,
      pairs: [config.pair],
      strategy: config.strategy,
    };

    const results: OptimizationResultEntry[] = [];

    for (let i = 0; i < combinations.length; i++) {
      const params = combinations[i];

      // Apply parameters to strategy if callback provided
      if (applyParams) {
        applyParams(strategy, params);
      }

      const result: BacktestResult = await this.backtestEngine.run(candleMap, strategy, backtestConfig);
      const score = extractScore(result.metrics, config.objective);

      results.push({ params, score, metrics: result.metrics });

      if ((i + 1) % 10 === 0 || i === combinations.length - 1) {
        this.logger.info(`Optimizer: ${i + 1}/${totalCombinations} complete`);
      }
    }

    // Sort by score descending (best first)
    results.sort((a, b) => b.score - a.score);

    const bestResult = results[0];

    this.logger.info(
      `Optimizer complete: best ${config.objective}=${bestResult.score.toFixed(4)}, ` +
      `params=${JSON.stringify(bestResult.params)}`,
    );

    return {
      bestParams: bestResult.params,
      bestScore: bestResult.score,
      totalCombinations,
      results,
    };
  }
}
