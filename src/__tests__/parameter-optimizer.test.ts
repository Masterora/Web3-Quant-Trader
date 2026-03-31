import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ParameterOptimizer, generateCombinations, extractScore } from '../backtest/parameter-optimizer';
import type { OptimizerConfig, ParameterRange } from '../backtest/parameter-optimizer';
import type { BacktestMetrics } from '../backtest/backtest-engine';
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

function makeCandle(close: number, timestamp: number): Candle {
  return {
    timestamp,
    open: close * 0.99,
    high: close * 1.02,
    low: close * 0.98,
    close,
    volume: 1000,
  };
}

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

describe('generateCombinations', () => {
  it('returns single empty object for no parameters', () => {
    const result = generateCombinations([]);
    expect(result).toEqual([{}]);
  });

  it('generates correct combinations for one parameter', () => {
    const params: ParameterRange[] = [
      { name: 'period', values: [10, 20, 30] },
    ];
    const result = generateCombinations(params);
    expect(result).toHaveLength(3);
    expect(result).toEqual([
      { period: 10 },
      { period: 20 },
      { period: 30 },
    ]);
  });

  it('generates cartesian product for two parameters', () => {
    const params: ParameterRange[] = [
      { name: 'fast', values: [5, 10] },
      { name: 'slow', values: [20, 30, 40] },
    ];
    const result = generateCombinations(params);
    expect(result).toHaveLength(6); // 2 * 3
    expect(result).toContainEqual({ fast: 5, slow: 20 });
    expect(result).toContainEqual({ fast: 5, slow: 30 });
    expect(result).toContainEqual({ fast: 5, slow: 40 });
    expect(result).toContainEqual({ fast: 10, slow: 20 });
    expect(result).toContainEqual({ fast: 10, slow: 30 });
    expect(result).toContainEqual({ fast: 10, slow: 40 });
  });

  it('generates cartesian product for three parameters', () => {
    const params: ParameterRange[] = [
      { name: 'a', values: [1, 2] },
      { name: 'b', values: [3, 4] },
      { name: 'c', values: [5, 6] },
    ];
    const result = generateCombinations(params);
    expect(result).toHaveLength(8); // 2 * 2 * 2
  });

  it('handles single-value parameters', () => {
    const params: ParameterRange[] = [
      { name: 'a', values: [42] },
      { name: 'b', values: [1, 2, 3] },
    ];
    const result = generateCombinations(params);
    expect(result).toHaveLength(3);
    for (const combo of result) {
      expect(combo.a).toBe(42);
    }
  });

  it('handles empty values array in a parameter', () => {
    const params: ParameterRange[] = [
      { name: 'a', values: [] },
      { name: 'b', values: [1, 2] },
    ];
    const result = generateCombinations(params);
    expect(result).toHaveLength(0);
  });
});

describe('extractScore', () => {
  it('extracts sharpeRatio for sharpe objective', () => {
    const metrics = mockMetrics({ sharpeRatio: 2.5 });
    expect(extractScore(metrics, 'sharpe')).toBe(2.5);
  });

  it('extracts totalReturnPercent for totalReturn objective', () => {
    const metrics = mockMetrics({ totalReturnPercent: 15.5 });
    expect(extractScore(metrics, 'totalReturn')).toBe(15.5);
  });

  it('extracts profitFactor for profitFactor objective', () => {
    const metrics = mockMetrics({ profitFactor: 3.2 });
    expect(extractScore(metrics, 'profitFactor')).toBe(3.2);
  });
});

describe('ParameterOptimizer', () => {
  const baseTs = Date.UTC(2025, 0, 1);

  const mockBacktestEngine = {
    run: vi.fn(),
  };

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
    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [{ name: 'period', values: [10, 20] }],
      objective: 'sharpe',
    };

    const result = await optimizer.run([], mockStrategy, config);
    expect(result.results).toHaveLength(0);
    expect(result.totalCombinations).toBe(2);
    expect(result.bestScore).toBe(0);
  });

  it('runs one backtest when no parameters specified (empty params = one combo)', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    mockBacktestEngine.run.mockResolvedValue({
      trades: [],
      equityCurve: [],
      metrics: mockMetrics({ sharpeRatio: 1.0 }),
      signals: [],
    });

    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [],
      objective: 'sharpe',
    };

    const result = await optimizer.run(candles, mockStrategy, config);
    // With no parameters, generateCombinations returns [{}], totalCombinations = 1
    expect(result.totalCombinations).toBe(1);
    expect(mockBacktestEngine.run).toHaveBeenCalledTimes(1);
    expect(result.results).toHaveLength(1);
  });

  it('runs backtest for each parameter combination', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    mockBacktestEngine.run.mockResolvedValue({
      trades: [],
      equityCurve: [],
      metrics: mockMetrics({ sharpeRatio: 1.0 }),
      signals: [],
    });

    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [
        { name: 'fast', values: [5, 10] },
        { name: 'slow', values: [20, 30] },
      ],
      objective: 'sharpe',
    };

    const result = await optimizer.run(candles, mockStrategy, config);

    expect(mockBacktestEngine.run).toHaveBeenCalledTimes(4); // 2 * 2
    expect(result.totalCombinations).toBe(4);
    expect(result.results).toHaveLength(4);
  });

  it('selects the best parameters based on objective', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    let callIndex = 0;
    const sharpeValues = [1.0, 2.5, 0.5]; // Second call is best
    mockBacktestEngine.run.mockImplementation(async () => {
      const sharpe = sharpeValues[callIndex % sharpeValues.length];
      callIndex++;
      return {
        trades: [],
        equityCurve: [],
        metrics: mockMetrics({ sharpeRatio: sharpe }),
        signals: [],
      };
    });

    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [
        { name: 'period', values: [10, 20, 30] },
      ],
      objective: 'sharpe',
    };

    const result = await optimizer.run(candles, mockStrategy, config);

    expect(result.bestScore).toBe(2.5);
    expect(result.bestParams).toEqual({ period: 20 });
  });

  it('sorts results by score descending', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    let callIndex = 0;
    const returns = [5.0, 15.0, 10.0, -2.0];
    mockBacktestEngine.run.mockImplementation(async () => {
      const ret = returns[callIndex % returns.length];
      callIndex++;
      return {
        trades: [],
        equityCurve: [],
        metrics: mockMetrics({ totalReturnPercent: ret }),
        signals: [],
      };
    });

    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [
        { name: 'p', values: [1, 2, 3, 4] },
      ],
      objective: 'totalReturn',
    };

    const result = await optimizer.run(candles, mockStrategy, config);

    expect(result.results[0].score).toBe(15.0);
    expect(result.results[1].score).toBe(10.0);
    expect(result.results[2].score).toBe(5.0);
    expect(result.results[3].score).toBe(-2.0);
  });

  it('calls applyParams callback before each backtest', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    mockBacktestEngine.run.mockResolvedValue({
      trades: [],
      equityCurve: [],
      metrics: mockMetrics(),
      signals: [],
    });

    const applyParams = vi.fn();
    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [
        { name: 'period', values: [10, 20] },
      ],
      objective: 'sharpe',
    };

    await optimizer.run(candles, mockStrategy, config, applyParams);

    expect(applyParams).toHaveBeenCalledTimes(2);
    expect(applyParams).toHaveBeenCalledWith(mockStrategy, { period: 10 });
    expect(applyParams).toHaveBeenCalledWith(mockStrategy, { period: 20 });
  });

  it('works with profitFactor objective', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    let callIndex = 0;
    const pfValues = [1.2, 3.5, 2.1];
    mockBacktestEngine.run.mockImplementation(async () => {
      const pf = pfValues[callIndex % pfValues.length];
      callIndex++;
      return {
        trades: [],
        equityCurve: [],
        metrics: mockMetrics({ profitFactor: pf }),
        signals: [],
      };
    });

    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [
        { name: 'x', values: [1, 2, 3] },
      ],
      objective: 'profitFactor',
    };

    const result = await optimizer.run(candles, mockStrategy, config);

    expect(result.bestScore).toBe(3.5);
    expect(result.bestParams).toEqual({ x: 2 });
  });

  it('each result contains correct params and metrics', async () => {
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(100, baseTs + i * DAY_MS));

    mockBacktestEngine.run.mockResolvedValue({
      trades: [],
      equityCurve: [],
      metrics: mockMetrics({ sharpeRatio: 1.0, totalReturnPercent: 5, winRate: 0.55 }),
      signals: [],
    });

    const optimizer = new ParameterOptimizer(mockBacktestEngine as any);
    const config: OptimizerConfig = {
      strategy: 'test', pair: 'ETH/USDC', days: 30, initialCapital: 1000,
      parameters: [
        { name: 'a', values: [1, 2] },
      ],
      objective: 'sharpe',
    };

    const result = await optimizer.run(candles, mockStrategy, config);

    for (const r of result.results) {
      expect(r.params).toBeDefined();
      expect(r.score).toBe(1.0);
      expect(r.metrics.totalReturnPercent).toBe(5);
      expect(r.metrics.winRate).toBe(0.55);
    }
  });
});
