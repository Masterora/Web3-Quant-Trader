import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WalkForwardEngine, generateWindows } from '../backtest/walk-forward';
import type { WalkForwardConfig } from '../backtest/walk-forward';
import type { BacktestResult, BacktestMetrics } from '../backtest/backtest-engine';
import type { Candle } from '../utils/types';

// Mock logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

/** Create a candle at a given day offset from baseTimestamp */
function makeCandle(dayOffset: number, close: number, baseTimestamp: number): Candle {
  return {
    timestamp: baseTimestamp + dayOffset * DAY_MS,
    open: close * 0.99,
    high: close * 1.02,
    low: close * 0.98,
    close,
    volume: 1000,
  };
}

/** Create a mock BacktestMetrics */
function mockMetrics(overrides: Partial<BacktestMetrics> = {}): BacktestMetrics {
  return {
    totalReturn: 100,
    totalReturnPercent: 10,
    annualizedReturn: 20,
    sharpeRatio: 1.5,
    sortinoRatio: 2.0,
    maxDrawdown: 5,
    maxDrawdownDuration: 3 * DAY_MS,
    winRate: 0.6,
    profitFactor: 1.8,
    avgWin: 50,
    avgLoss: 30,
    totalTrades: 10,
    avgHoldingPeriod: 2 * DAY_MS,
    ...overrides,
  };
}

/** Create a mock BacktestResult */
function mockResult(overrides: Partial<BacktestMetrics> = {}, initialCapital = 1000): BacktestResult {
  const metrics = mockMetrics(overrides);
  return {
    trades: [],
    equityCurve: [
      { timestamp: Date.now() - DAY_MS, value: initialCapital },
      { timestamp: Date.now(), value: initialCapital * (1 + metrics.totalReturnPercent / 100) },
    ],
    metrics,
    signals: [],
  };
}

describe('generateWindows', () => {
  const baseTs = Date.UTC(2025, 0, 1); // Jan 1 2025

  it('generates correct number of windows for simple case', () => {
    // 100 days of data, train=60, test=20, step=10
    // Window 0: train [0,60), test [60,80) -> needs 80 days
    // Window 1: train [10,70), test [70,90) -> needs 90 days
    // Window 2: train [20,80), test [80,100) -> needs 100 days
    // Window 3: train [30,90), test [90,110) -> needs 110 days -> out of range
    const dataEnd = baseTs + 100 * DAY_MS;
    const windows = generateWindows(baseTs, dataEnd, 60, 20, 10);
    expect(windows.length).toBe(3);
  });

  it('returns empty when data too short for even one window', () => {
    // Need at least 80 days, but only have 70
    const dataEnd = baseTs + 70 * DAY_MS;
    const windows = generateWindows(baseTs, dataEnd, 60, 20, 10);
    expect(windows.length).toBe(0);
  });

  it('returns exactly one window when data matches exactly', () => {
    const dataEnd = baseTs + 80 * DAY_MS;
    const windows = generateWindows(baseTs, dataEnd, 60, 20, 10);
    expect(windows.length).toBe(1);
    expect(windows[0].trainStart).toBe(baseTs);
    expect(windows[0].trainEnd).toBe(baseTs + 60 * DAY_MS);
    expect(windows[0].testStart).toBe(baseTs + 60 * DAY_MS);
    expect(windows[0].testEnd).toBe(baseTs + 80 * DAY_MS);
  });

  it('train end equals test start (contiguous)', () => {
    const dataEnd = baseTs + 200 * DAY_MS;
    const windows = generateWindows(baseTs, dataEnd, 60, 20, 10);
    for (const w of windows) {
      expect(w.trainEnd).toBe(w.testStart);
    }
  });

  it('each successive window is stepped by stepDays', () => {
    const dataEnd = baseTs + 200 * DAY_MS;
    const windows = generateWindows(baseTs, dataEnd, 60, 20, 10);
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i].trainStart - windows[i - 1].trainStart).toBe(10 * DAY_MS);
    }
  });

  it('handles custom window sizes', () => {
    const dataEnd = baseTs + 50 * DAY_MS;
    const windows = generateWindows(baseTs, dataEnd, 20, 10, 5);
    // Window 0: [0,20) + [20,30) = 30 days needed
    // Window 1: [5,25) + [25,35) = 35 days needed
    // Window 2: [10,30) + [30,40) = 40 days needed
    // Window 3: [15,35) + [35,45) = 45 days needed
    // Window 4: [20,40) + [40,50) = 50 days needed
    // Window 5: [25,45) + [45,55) = 55 days needed -> out
    expect(windows.length).toBe(5);
  });
});

describe('WalkForwardEngine', () => {
  const baseTs = Date.UTC(2025, 0, 1);

  // Create mock backtest engine
  const mockBacktestEngine = {
    run: vi.fn(),
  };

  // Create mock strategy
  const mockStrategy = {
    name: 'test_strategy',
    analyze: vi.fn(),
    getMinCandlesRequired: () => 5,
    initialize: vi.fn(),
    dispose: vi.fn(),
    getRequiredTimeframes: () => undefined,
    analyzeMultiTimeframe: vi.fn(),
    getCloses: vi.fn(),
    createSignal: vi.fn(),
  } as any;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty result for empty candles', async () => {
    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run([], mockStrategy, config);
    expect(result.windows).toHaveLength(0);
    expect(result.consistencyRatio).toBe(0);
    expect(result.stitchedEquityCurve).toHaveLength(0);
  });

  it('returns empty result when data too short for any window', async () => {
    // 50 days of data, need at least 80 (60 train + 20 test)
    const candles = Array.from({ length: 50 }, (_, i) => makeCandle(i, 100 + i, baseTs));
    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);
    expect(result.windows).toHaveLength(0);
  });

  it('executes correct number of windows and calls backtest for each', async () => {
    // 101 days of candles (day 0-100) -> 3 windows with default 60/20/10 params
    const candles = Array.from({ length: 101 }, (_, i) => makeCandle(i, 100, baseTs));

    // Mock backtest returns
    mockBacktestEngine.run.mockResolvedValue(mockResult({ totalReturnPercent: 5 }));

    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);

    // 3 windows x 2 backtests (train + test) = 6 calls
    expect(mockBacktestEngine.run).toHaveBeenCalledTimes(6);
    expect(result.windows).toHaveLength(3);
  });

  it('reports per-window IS and OOS metrics', async () => {
    const candles = Array.from({ length: 101 }, (_, i) => makeCandle(i, 100, baseTs));

    let callCount = 0;
    mockBacktestEngine.run.mockImplementation(async () => {
      callCount++;
      // Alternate: train returns 10%, test returns 5%
      if (callCount % 2 === 1) {
        return mockResult({ totalReturnPercent: 10 });
      } else {
        return mockResult({ totalReturnPercent: 5 });
      }
    });

    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);

    for (const w of result.windows) {
      expect(w.inSampleMetrics.totalReturnPercent).toBe(10);
      expect(w.outOfSampleMetrics.totalReturnPercent).toBe(5);
    }
  });

  it('computes consistency ratio correctly', async () => {
    const candles = Array.from({ length: 101 }, (_, i) => makeCandle(i, 100, baseTs));

    let callCount = 0;
    mockBacktestEngine.run.mockImplementation(async () => {
      callCount++;
      // Train calls: 1, 3, 5 -> return positive
      // Test calls: 2 -> positive, 4 -> negative, 6 -> positive
      if (callCount % 2 === 1) {
        return mockResult({ totalReturnPercent: 10 }); // IS always positive
      }
      // Window 0 test (call 2) -> positive
      // Window 1 test (call 4) -> negative
      // Window 2 test (call 6) -> positive
      const testCallIndex = Math.floor(callCount / 2); // 1, 2, 3
      if (testCallIndex === 2) {
        return mockResult({ totalReturnPercent: -3 });
      }
      return mockResult({ totalReturnPercent: 5 });
    });

    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);

    // 2 out of 3 windows are profitable
    expect(result.consistencyRatio).toBeCloseTo(2 / 3, 5);
  });

  it('stitches equity curves from multiple windows', async () => {
    const candles = Array.from({ length: 101 }, (_, i) => makeCandle(i, 100, baseTs));

    mockBacktestEngine.run.mockImplementation(async () => {
      return {
        trades: [],
        equityCurve: [
          { timestamp: 1000, value: 1000 },
          { timestamp: 2000, value: 1100 },
        ],
        metrics: mockMetrics({ totalReturnPercent: 10 }),
        signals: [],
      };
    });

    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);

    expect(result.stitchedEquityCurve.length).toBeGreaterThan(0);
    // First point should be scaled to initialCapital
    expect(result.stitchedEquityCurve[0].value).toBe(1000);
    // Each window ends at 110% of its start, so after 3 windows: 1000 * 1.1^3
    const lastValue = result.stitchedEquityCurve[result.stitchedEquityCurve.length - 1].value;
    expect(lastValue).toBeCloseTo(1000 * 1.1 * 1.1 * 1.1, 0);
  });

  it('window dates are correctly assigned', async () => {
    const candles = Array.from({ length: 101 }, (_, i) => makeCandle(i, 100, baseTs));

    mockBacktestEngine.run.mockResolvedValue(mockResult());

    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);

    expect(result.windows[0].trainStart).toEqual(new Date(baseTs));
    expect(result.windows[0].trainEnd).toEqual(new Date(baseTs + 60 * DAY_MS));
    expect(result.windows[0].testStart).toEqual(new Date(baseTs + 60 * DAY_MS));
    expect(result.windows[0].testEnd).toEqual(new Date(baseTs + 80 * DAY_MS));

    expect(result.windows[1].trainStart).toEqual(new Date(baseTs + 10 * DAY_MS));
    expect(result.windows[1].trainEnd).toEqual(new Date(baseTs + 70 * DAY_MS));
  });

  it('aggregate OOS metrics reflect combined window performance', async () => {
    const candles = Array.from({ length: 101 }, (_, i) => makeCandle(i, 100, baseTs));

    let callCount = 0;
    mockBacktestEngine.run.mockImplementation(async () => {
      callCount++;
      if (callCount % 2 === 1) {
        return mockResult({ totalReturnPercent: 10 }); // IS
      }
      return mockResult({ totalReturnPercent: 5, sharpeRatio: 1.2, totalTrades: 8 }); // OOS
    });

    const engine = new WalkForwardEngine(mockBacktestEngine as any);
    const config: WalkForwardConfig = {
      trainDays: 60, testDays: 20, stepDays: 10,
      strategy: 'test', pair: 'ETH/USDC', initialCapital: 1000,
    };

    const result = await engine.run(candles, mockStrategy, config);

    // Aggregate OOS metrics should exist with sensible values
    expect(result.aggregateOOSMetrics).toBeDefined();
    expect(result.aggregateOOSMetrics.totalTrades).toBe(24); // 8 trades x 3 windows
    expect(result.aggregateOOSMetrics.sharpeRatio).toBeCloseTo(1.2, 1);
  });
});
