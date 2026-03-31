import { getLogger } from '../utils/logger';
import { BacktestEngine, BacktestConfig, BacktestMetrics, BacktestResult } from './backtest-engine';
import type { BaseStrategy } from '../strategies/base-strategy';
import type { Candle } from '../utils/types';

// ---- Interfaces ----

export interface WalkForwardConfig {
  trainDays: number;   // default 60
  testDays: number;    // default 20
  stepDays: number;    // default 10
  strategy: string;
  pair: string;
  initialCapital: number;
}

export interface WalkForwardWindow {
  windowIndex: number;
  trainStart: Date;
  trainEnd: Date;
  testStart: Date;
  testEnd: Date;
  inSampleMetrics: BacktestMetrics;
  outOfSampleMetrics: BacktestMetrics;
}

export interface WalkForwardResult {
  windows: WalkForwardWindow[];
  aggregateOOSMetrics: BacktestMetrics;
  consistencyRatio: number;  // % of OOS windows that were profitable
  stitchedEquityCurve: { timestamp: number; value: number }[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Generates rolling train/test windows from a date range.
 */
export function generateWindows(
  dataStartMs: number,
  dataEndMs: number,
  trainDays: number,
  testDays: number,
  stepDays: number,
): { trainStart: number; trainEnd: number; testStart: number; testEnd: number }[] {
  const windows: { trainStart: number; trainEnd: number; testStart: number; testEnd: number }[] = [];

  const trainMs = trainDays * DAY_MS;
  const testMs = testDays * DAY_MS;
  const stepMs = stepDays * DAY_MS;

  let windowStart = dataStartMs;

  while (windowStart + trainMs + testMs <= dataEndMs) {
    const trainStart = windowStart;
    const trainEnd = windowStart + trainMs;
    const testStart = trainEnd;
    const testEnd = trainEnd + testMs;

    windows.push({ trainStart, trainEnd, testStart, testEnd });
    windowStart += stepMs;
  }

  return windows;
}

/**
 * Filters candles to those within [startMs, endMs).
 */
function filterCandles(candles: Candle[], startMs: number, endMs: number): Candle[] {
  return candles.filter(c => c.timestamp >= startMs && c.timestamp < endMs);
}

/**
 * Aggregates multiple BacktestMetrics from out-of-sample windows into a single summary.
 * Uses weighted averages where appropriate and recalculates aggregate values.
 */
function aggregateMetrics(windowResults: { metrics: BacktestMetrics; tradeCount: number }[]): BacktestMetrics {
  if (windowResults.length === 0) {
    return emptyMetrics();
  }

  const totalTrades = windowResults.reduce((s, w) => s + w.metrics.totalTrades, 0);
  const totalReturn = windowResults.reduce((s, w) => s + w.metrics.totalReturn, 0);

  // Compound the return percentages
  let compoundedValue = 1;
  for (const w of windowResults) {
    compoundedValue *= (1 + w.metrics.totalReturnPercent / 100);
  }
  const totalReturnPercent = (compoundedValue - 1) * 100;

  // Simple averages for ratios
  const n = windowResults.length;
  const avgSharpe = windowResults.reduce((s, w) => s + w.metrics.sharpeRatio, 0) / n;
  const avgSortino = windowResults.reduce((s, w) => s + w.metrics.sortinoRatio, 0) / n;
  const maxDrawdown = Math.max(...windowResults.map(w => w.metrics.maxDrawdown));
  const maxDrawdownDuration = Math.max(...windowResults.map(w => w.metrics.maxDrawdownDuration));

  // Weighted win rate by number of trades
  const totalRoundTrips = windowResults.reduce((s, w) => {
    // totalTrades includes both BUY and SELL; approximate round trips
    const approxRoundTrips = Math.floor(w.metrics.totalTrades / 2);
    return s + approxRoundTrips;
  }, 0);
  const weightedWinRate = totalRoundTrips > 0
    ? windowResults.reduce((s, w) => {
        const approxRoundTrips = Math.floor(w.metrics.totalTrades / 2);
        return s + w.metrics.winRate * approxRoundTrips;
      }, 0) / totalRoundTrips
    : 0;

  const avgProfitFactor = windowResults.reduce((s, w) => s + w.metrics.profitFactor, 0) / n;
  const avgWin = windowResults.reduce((s, w) => s + w.metrics.avgWin, 0) / n;
  const avgLoss = windowResults.reduce((s, w) => s + w.metrics.avgLoss, 0) / n;
  const avgHoldingPeriod = windowResults.reduce((s, w) => s + w.metrics.avgHoldingPeriod, 0) / n;

  // Approximate annualized return from compounded
  const totalDays = windowResults.length > 0
    ? windowResults.reduce((s, _w) => s + 1, 0) * 20 // rough: each window ~ testDays
    : 365;
  const years = Math.max(totalDays / 365, 1 / 365);
  const annualizedReturn = (Math.pow(compoundedValue, 1 / years) - 1) * 100;

  return {
    totalReturn,
    totalReturnPercent,
    annualizedReturn,
    sharpeRatio: avgSharpe,
    sortinoRatio: avgSortino,
    maxDrawdown,
    maxDrawdownDuration,
    winRate: weightedWinRate,
    profitFactor: avgProfitFactor,
    avgWin,
    avgLoss,
    totalTrades,
    avgHoldingPeriod,
  };
}

function emptyMetrics(): BacktestMetrics {
  return {
    totalReturn: 0,
    totalReturnPercent: 0,
    annualizedReturn: 0,
    sharpeRatio: 0,
    sortinoRatio: 0,
    maxDrawdown: 0,
    maxDrawdownDuration: 0,
    winRate: 0,
    profitFactor: 0,
    avgWin: 0,
    avgLoss: 0,
    totalTrades: 0,
    avgHoldingPeriod: 0,
  };
}

/**
 * Walk-Forward Analysis Engine
 *
 * Performs rolling train/test backtests to assess out-of-sample strategy performance.
 * For each window:
 *   - Train period: run backtest to get in-sample metrics
 *   - Test period: run backtest with same strategy to get out-of-sample metrics
 * Then stitch out-of-sample equity curves together and report overall OOS metrics.
 */
export class WalkForwardEngine {
  private logger = getLogger();
  private backtestEngine: BacktestEngine;

  constructor(backtestEngine?: BacktestEngine) {
    this.backtestEngine = backtestEngine ?? new BacktestEngine();
  }

  async run(
    candles: Candle[],
    strategy: BaseStrategy,
    config: WalkForwardConfig,
  ): Promise<WalkForwardResult> {
    const trainDays = config.trainDays ?? 60;
    const testDays = config.testDays ?? 20;
    const stepDays = config.stepDays ?? 10;

    if (candles.length === 0) {
      return {
        windows: [],
        aggregateOOSMetrics: emptyMetrics(),
        consistencyRatio: 0,
        stitchedEquityCurve: [],
      };
    }

    const dataStart = candles[0].timestamp;
    const dataEnd = candles[candles.length - 1].timestamp;

    const windowDefs = generateWindows(dataStart, dataEnd, trainDays, testDays, stepDays);

    this.logger.info(
      `Walk-forward: ${windowDefs.length} windows, train=${trainDays}d, test=${testDays}d, step=${stepDays}d`,
    );

    if (windowDefs.length === 0) {
      return {
        windows: [],
        aggregateOOSMetrics: emptyMetrics(),
        consistencyRatio: 0,
        stitchedEquityCurve: [],
      };
    }

    const windows: WalkForwardWindow[] = [];
    const oosEquityCurves: { timestamp: number; value: number }[][] = [];
    const oosWindowResults: { metrics: BacktestMetrics; tradeCount: number }[] = [];

    for (let i = 0; i < windowDefs.length; i++) {
      const wd = windowDefs[i];

      // Filter candles for train and test periods
      const trainCandles = filterCandles(candles, wd.trainStart, wd.trainEnd);
      const testCandles = filterCandles(candles, wd.testStart, wd.testEnd);

      // Run in-sample (train) backtest
      const trainResult = await this.runBacktest(
        trainCandles,
        strategy,
        config,
        wd.trainStart,
        wd.trainEnd,
      );

      // Run out-of-sample (test) backtest
      const testResult = await this.runBacktest(
        testCandles,
        strategy,
        config,
        wd.testStart,
        wd.testEnd,
      );

      windows.push({
        windowIndex: i,
        trainStart: new Date(wd.trainStart),
        trainEnd: new Date(wd.trainEnd),
        testStart: new Date(wd.testStart),
        testEnd: new Date(wd.testEnd),
        inSampleMetrics: trainResult.metrics,
        outOfSampleMetrics: testResult.metrics,
      });

      oosEquityCurves.push(testResult.equityCurve);
      oosWindowResults.push({
        metrics: testResult.metrics,
        tradeCount: testResult.trades.length,
      });

      this.logger.info(
        `Window ${i}: IS return=${trainResult.metrics.totalReturnPercent.toFixed(2)}%, ` +
        `OOS return=${testResult.metrics.totalReturnPercent.toFixed(2)}%`,
      );
    }

    // Stitch out-of-sample equity curves
    const stitchedEquityCurve = this.stitchEquityCurves(oosEquityCurves, config.initialCapital);

    // Compute aggregate OOS metrics
    const aggregateOOSMetrics = aggregateMetrics(oosWindowResults);

    // Consistency ratio: percentage of OOS windows that were profitable
    const profitableWindows = windows.filter(w => w.outOfSampleMetrics.totalReturnPercent > 0).length;
    const consistencyRatio = windows.length > 0 ? profitableWindows / windows.length : 0;

    this.logger.info(
      `Walk-forward complete: ${windows.length} windows, consistency=${(consistencyRatio * 100).toFixed(1)}%, ` +
      `OOS return=${aggregateOOSMetrics.totalReturnPercent.toFixed(2)}%`,
    );

    return {
      windows,
      aggregateOOSMetrics,
      consistencyRatio,
      stitchedEquityCurve,
    };
  }

  private async runBacktest(
    candles: Candle[],
    strategy: BaseStrategy,
    config: WalkForwardConfig,
    startDate: number,
    endDate: number,
  ): Promise<BacktestResult> {
    if (candles.length === 0) {
      return {
        trades: [],
        equityCurve: [],
        metrics: emptyMetrics(),
        signals: [],
      };
    }

    const candleMap = new Map<string, Candle[]>([[config.pair, candles]]);
    const backtestConfig: BacktestConfig = {
      startDate,
      endDate,
      initialCapital: config.initialCapital,
      pairs: [config.pair],
      strategy: config.strategy,
    };

    return this.backtestEngine.run(candleMap, strategy, backtestConfig);
  }

  /**
   * Stitch together out-of-sample equity curves into one continuous curve.
   * Each subsequent window's curve is scaled so its start matches the previous end.
   */
  private stitchEquityCurves(
    curves: { timestamp: number; value: number }[][],
    initialCapital: number,
  ): { timestamp: number; value: number }[] {
    const stitched: { timestamp: number; value: number }[] = [];

    let currentValue = initialCapital;

    for (const curve of curves) {
      if (curve.length === 0) continue;

      const curveStart = curve[0].value;
      if (curveStart === 0) {
        // Avoid division by zero; just append raw values
        for (const point of curve) {
          stitched.push({ timestamp: point.timestamp, value: currentValue });
        }
        continue;
      }

      const scale = currentValue / curveStart;

      for (const point of curve) {
        stitched.push({
          timestamp: point.timestamp,
          value: point.value * scale,
        });
      }

      // Update currentValue to the end of this curve (scaled)
      currentValue = curve[curve.length - 1].value * scale;
    }

    return stitched;
  }
}
