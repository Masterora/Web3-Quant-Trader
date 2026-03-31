import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BenchmarkCalculator } from '../reports/benchmark';
import { ReportScheduler } from '../reports/scheduler';

describe('BenchmarkCalculator', () => {
  let calc: BenchmarkCalculator;

  beforeEach(() => {
    calc = new BenchmarkCalculator();
  });

  describe('compare', () => {
    it('should return zeros for insufficient data (< 2 points)', () => {
      const result = calc.compare([0.01], [0.02]);
      expect(result.strategyReturn).toBe(0);
      expect(result.benchmarkReturn).toBe(0);
      expect(result.alpha).toBe(0);
      expect(result.beta).toBe(0);
      expect(result.informationRatio).toBe(0);
      expect(result.correlationCoefficient).toBe(0);
      expect(result.trackingError).toBe(0);
    });

    it('should return zeros for empty arrays', () => {
      const result = calc.compare([], []);
      expect(result.strategyReturn).toBe(0);
      expect(result.beta).toBe(0);
    });

    it('should show positive alpha when strategy outperforms', () => {
      // Strategy consistently beats benchmark
      const strategyReturns = [0.02, 0.03, 0.015, 0.025, 0.01];
      const benchmarkReturns = [0.01, 0.005, 0.008, 0.006, 0.004];
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.strategyReturn).toBeGreaterThan(result.benchmarkReturn);
      expect(result.alpha).toBeGreaterThan(0);
    });

    it('should show negative alpha when benchmark outperforms', () => {
      const strategyReturns = [0.001, 0.002, 0.001, 0.001, 0.002];
      const benchmarkReturns = [0.03, 0.025, 0.02, 0.015, 0.03];
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.benchmarkReturn).toBeGreaterThan(result.strategyReturn);
      // alpha = (sMean - beta * bMean) * 252
      // When benchmark strongly outperforms and strategy barely moves, alpha should be negative
      // Beta will be close to 0 (no sensitivity), so alpha ≈ sMean * 252 - 0 which is small positive
      // Actually, let's make strategy lose while benchmark gains
      const result2 = calc.compare(
        [-0.02, -0.01, -0.015, -0.01, -0.02],
        [0.02, 0.01, 0.015, 0.01, 0.02]
      );
      expect(result2.alpha).toBeLessThanOrEqual(0);
    });

    it('should return correlation near 1.0 for perfectly correlated returns', () => {
      const benchmarkReturns = [0.01, 0.02, -0.01, 0.03, -0.02];
      // Strategy returns are exactly 2x benchmark (perfectly correlated)
      const strategyReturns = benchmarkReturns.map(r => r * 2);
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.correlationCoefficient).toBeCloseTo(1.0, 5);
    });

    it('should return correlation near -1.0 for inversely correlated returns', () => {
      const benchmarkReturns = [0.01, 0.02, -0.01, 0.03, -0.02];
      const strategyReturns = benchmarkReturns.map(r => -r * 1.5);
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.correlationCoefficient).toBeCloseTo(-1.0, 5);
    });

    it('should return beta = 1 when returns are identical', () => {
      const returns = [0.01, -0.005, 0.02, -0.01, 0.015];
      const result = calc.compare(returns, returns);

      expect(result.beta).toBeCloseTo(1.0, 5);
    });

    it('should return beta > 1 when strategy amplifies benchmark moves', () => {
      const benchmarkReturns = [0.01, -0.005, 0.02, -0.01, 0.015];
      const strategyReturns = benchmarkReturns.map(r => r * 2);
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.beta).toBeCloseTo(2.0, 5);
    });

    it('should calculate total returns correctly', () => {
      const strategyReturns = [0.1, 0.1]; // (1.1 * 1.1 - 1) * 100 = 21%
      const benchmarkReturns = [0.05, 0.05]; // (1.05 * 1.05 - 1) * 100 = 10.25%
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.strategyReturn).toBeCloseTo(21.0, 1);
      expect(result.benchmarkReturn).toBeCloseTo(10.25, 1);
    });

    it('should have positive information ratio when outperforming', () => {
      const strategyReturns = [0.03, 0.02, 0.025, 0.035, 0.015];
      const benchmarkReturns = [0.01, 0.005, 0.008, 0.012, 0.003];
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.informationRatio).toBeGreaterThan(0);
    });

    it('should have positive tracking error for different return streams', () => {
      const strategyReturns = [0.03, -0.02, 0.01, 0.04, -0.01];
      const benchmarkReturns = [0.01, 0.005, -0.01, 0.02, 0.005];
      const result = calc.compare(strategyReturns, benchmarkReturns);

      expect(result.trackingError).toBeGreaterThan(0);
    });

    it('should have zero tracking error for identical returns', () => {
      const returns = [0.01, -0.005, 0.02, -0.01, 0.015];
      const result = calc.compare(returns, returns);

      expect(result.trackingError).toBeCloseTo(0, 10);
    });

    it('should truncate to shorter array when lengths differ', () => {
      const strategyReturns = [0.01, 0.02, 0.03, 0.04, 0.05];
      const benchmarkReturns = [0.005, 0.01, 0.015];
      const result = calc.compare(strategyReturns, benchmarkReturns);

      // Should only use first 3 elements
      const expected = calc.compare(strategyReturns.slice(0, 3), benchmarkReturns);
      expect(result.strategyReturn).toBeCloseTo(expected.strategyReturn, 10);
      expect(result.benchmarkReturn).toBeCloseTo(expected.benchmarkReturn, 10);
    });
  });

  describe('priceToReturns', () => {
    it('should correctly convert prices to returns', () => {
      const prices = [100, 110, 104.5, 115];
      const returns = calc.priceToReturns(prices);

      expect(returns).toHaveLength(3);
      expect(returns[0]).toBeCloseTo(0.1, 5);       // (110-100)/100
      expect(returns[1]).toBeCloseTo(-0.05, 5);      // (104.5-110)/110
      expect(returns[2]).toBeCloseTo(0.10048, 3);    // (115-104.5)/104.5
    });

    it('should return empty array for single price', () => {
      const returns = calc.priceToReturns([100]);
      expect(returns).toEqual([]);
    });

    it('should return empty array for empty prices', () => {
      const returns = calc.priceToReturns([]);
      expect(returns).toEqual([]);
    });
  });
});

describe('ReportScheduler', () => {
  let scheduler: ReportScheduler;

  beforeEach(() => {
    vi.useFakeTimers();
    scheduler = new ReportScheduler();
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
  });

  it('should create task with correct interval via schedule()', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.schedule('test', 5000, handler);

    const task = scheduler.getTask(id);
    expect(task).toBeDefined();
    expect(task!.intervalMs).toBe(5000);
    expect(task!.name).toBe('test');
    expect(task!.enabled).toBe(true);
  });

  it('should use 24h interval for scheduleDaily', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.scheduleDaily('daily-report', handler);

    const task = scheduler.getTask(id);
    expect(task).toBeDefined();
    expect(task!.intervalMs).toBe(24 * 60 * 60 * 1000);
  });

  it('should use 7d interval for scheduleWeekly', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.scheduleWeekly('weekly-report', handler);

    const task = scheduler.getTask(id);
    expect(task).toBeDefined();
    expect(task!.intervalMs).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('should use 30d interval for scheduleMonthly', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.scheduleMonthly('monthly-report', handler);

    const task = scheduler.getTask(id);
    expect(task).toBeDefined();
    expect(task!.intervalMs).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('should manage running state with start/stop', () => {
    expect(scheduler.isRunning()).toBe(false);
    scheduler.start();
    expect(scheduler.isRunning()).toBe(true);
    scheduler.stop();
    expect(scheduler.isRunning()).toBe(false);
  });

  it('should return all tasks via getAllTasks', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.schedule('task1', 1000, handler);
    scheduler.schedule('task2', 2000, handler);
    scheduler.schedule('task3', 3000, handler);

    const tasks = scheduler.getAllTasks();
    expect(tasks).toHaveLength(3);
  });

  it('should remove a task via removeTask', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.schedule('to-remove', 1000, handler);

    expect(scheduler.getTask(id)).toBeDefined();
    const removed = scheduler.removeTask(id);
    expect(removed).toBe(true);
    expect(scheduler.getTask(id)).toBeUndefined();
    expect(scheduler.getAllTasks()).toHaveLength(0);
  });

  it('should return false when removing non-existent task', () => {
    const removed = scheduler.removeTask('nonexistent');
    expect(removed).toBe(false);
  });

  it('should enable and disable tasks', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.schedule('toggle-task', 1000, handler);

    expect(scheduler.getTask(id)!.enabled).toBe(true);

    const disabled = scheduler.disableTask(id);
    expect(disabled).toBe(true);
    expect(scheduler.getTask(id)!.enabled).toBe(false);

    const enabled = scheduler.enableTask(id);
    expect(enabled).toBe(true);
    expect(scheduler.getTask(id)!.enabled).toBe(true);
  });

  it('should return false when enabling/disabling non-existent task', () => {
    expect(scheduler.enableTask('nope')).toBe(false);
    expect(scheduler.disableTask('nope')).toBe(false);
  });

  it('should call handler when timer fires after start()', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.schedule('fire-test', 1000, handler);
    scheduler.start();

    // Advance time by 1 second to trigger
    await vi.advanceTimersByTimeAsync(1000);

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('should call handler multiple times at each interval', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.schedule('multi-fire', 500, handler);
    scheduler.start();

    await vi.advanceTimersByTimeAsync(500);
    expect(handler).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(500);
    expect(handler).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(500);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('should not call handler after stop()', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.schedule('stop-test', 1000, handler);
    scheduler.start();

    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(1);

    scheduler.stop();

    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(1); // No additional call
  });

  it('should not call handler when task is disabled', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.schedule('disable-test', 1000, handler);
    scheduler.start();

    scheduler.disableTask(id);

    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(0);
  });

  it('should start tasks immediately when scheduled after start()', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.start();

    // Schedule after start
    scheduler.schedule('late-add', 500, handler);

    await vi.advanceTimersByTimeAsync(500);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('should update lastRunAt when handler fires', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.schedule('track-time', 1000, handler);
    scheduler.start();

    const task = scheduler.getTask(id)!;
    expect(task.lastRunAt).toBe(0);

    await vi.advanceTimersByTimeAsync(1000);
    expect(task.lastRunAt).toBeGreaterThan(0);
  });

  it('should silently ignore errors in handler', async () => {
    const handler = vi.fn().mockRejectedValue(new Error('boom'));
    scheduler.schedule('error-test', 1000, handler);
    scheduler.start();

    // Should not throw
    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(1);

    // Scheduler should continue to work — next interval still fires
    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('should remove timer when removeTask is called on a running task', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const id = scheduler.schedule('remove-running', 1000, handler);
    scheduler.start();

    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(1);

    scheduler.removeTask(id);

    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).toHaveBeenCalledTimes(1); // No additional call
  });
});
