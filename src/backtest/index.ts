export { BacktestEngine } from './backtest-engine';
export type { BacktestConfig, BacktestResult, BacktestTrade, BacktestMetrics } from './backtest-engine';

export { WalkForwardEngine, generateWindows } from './walk-forward';
export type { WalkForwardConfig, WalkForwardWindow, WalkForwardResult } from './walk-forward';

export { ParameterOptimizer, generateCombinations, extractScore } from './parameter-optimizer';
export type { ParameterRange, OptimizerConfig, OptimizationResult, OptimizationResultEntry } from './parameter-optimizer';
