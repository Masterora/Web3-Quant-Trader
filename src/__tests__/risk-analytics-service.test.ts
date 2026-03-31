import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RiskAnalyticsService } from '../risk/risk-analytics-service';
import type { RiskAnalyticsConfig, AnalyticsDataInput } from '../risk/risk-analytics-service';
import type { PositionForVaR, VaRResult } from '../risk/var-calculator';
import type { PortfolioAnalytics } from '../risk/portfolio-analytics';

// ── Mock EventBus (avoid importing real one which pulls logger) ──────────
const mockEventBus = {
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn().mockResolvedValue(undefined),
  emitSync: vi.fn(),
  once: vi.fn(),
  removeAll: vi.fn(),
  listenerCount: vi.fn(),
};

// ── Mock calculators ────────────────────────────────────────────────────
const sampleVaRResult: VaRResult = {
  historicalVaR95: 100,
  historicalVaR99: 150,
  parametricVaR95: 110,
  parametricVaR99: 160,
  cVaR95: 120,
  cVaR99: 170,
  portfolioValue: 10000,
  timestamp: 1000,
};

const sampleAnalytics: PortfolioAnalytics = {
  sharpeRatio: 1.5,
  sortinoRatio: 2.0,
  calmarRatio: 0.8,
  maxDrawdown: 0.1,
  maxDrawdownDuration: 5,
  annualizedReturn: 0.25,
  volatility: 0.15,
  winRate: 0.6,
  profitFactor: 1.8,
  totalTrades: 50,
};

const mockVarCalc = {
  calculate: vi.fn().mockReturnValue(sampleVaRResult),
  calculateHistoricalVaR: vi.fn(),
  calculateParametricVaR: vi.fn(),
  calculateCVaR: vi.fn(),
};

const mockPortfolioAnalytics = {
  calculate: vi.fn().mockReturnValue(sampleAnalytics),
  calculateSharpeRatio: vi.fn(),
  calculateSortinoRatio: vi.fn(),
  calculateCalmarRatio: vi.fn(),
  calculateMaxDrawdown: vi.fn(),
  calculateTradeStats: vi.fn(),
};

// ── Sample data ─────────────────────────────────────────────────────────
const samplePositions: PositionForVaR[] = [
  { pair: 'BTC/USDT', valueUSD: 5000, returns: [0.01, -0.02, 0.03, 0.005, -0.01] },
  { pair: 'ETH/USDT', valueUSD: 3000, returns: [0.02, -0.01, 0.01, -0.005, 0.015] },
];

const sampleAnalyticsData: AnalyticsDataInput = {
  dailyReturns: [0.01, -0.02, 0.03, 0.005, -0.01],
  equityCurve: [10000, 10100, 9898, 10195, 10246, 10143],
  tradePnls: [100, -50, 200, -30, 80],
};

// ── Helpers ─────────────────────────────────────────────────────────────
function createService(overrides?: {
  config?: RiskAnalyticsConfig;
  useEventBus?: boolean;
}) {
  return new RiskAnalyticsService({
    varCalculator: mockVarCalc as any,
    portfolioAnalytics: mockPortfolioAnalytics as any,
    eventBus: overrides?.useEventBus !== false ? (mockEventBus as any) : undefined,
    config: overrides?.config,
  });
}

// ═════════════════════════════════════════════════════════════════════════
describe('RiskAnalyticsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Constructor / Config ────────────────────────────────────────────
  describe('constructor defaults', () => {
    it('should default enabled to true', () => {
      const svc = createService();
      // Verify by observing that start() actually starts (it wont if disabled)
      svc.start();
      expect(svc.isRunning()).toBe(true);
      svc.stop();
    });

    it('should default updateIntervalMs to 60000', () => {
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      // After initial call, clear mocks to isolate interval fire
      mockVarCalc.calculate.mockClear();

      // Advance 59s — should NOT have fired again
      vi.advanceTimersByTime(59_999);
      expect(mockVarCalc.calculate).not.toHaveBeenCalled();

      // Advance 1ms more (total 60s) — should fire
      vi.advanceTimersByTime(1);
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(1);
      svc.stop();
    });
  });

  describe('custom config', () => {
    it('should apply custom updateIntervalMs', () => {
      const svc = createService({ config: { updateIntervalMs: 5000 } });
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      mockVarCalc.calculate.mockClear();

      vi.advanceTimersByTime(5000);
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(1);
      svc.stop();
    });

    it('should apply enabled=false', () => {
      const svc = createService({ config: { enabled: false } });
      svc.start();
      expect(svc.isRunning()).toBe(false);
    });
  });

  // ── start() ─────────────────────────────────────────────────────────
  describe('start()', () => {
    it('should run update immediately on start', () => {
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      // The calculate function should have been called once already
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(1);
      svc.stop();
    });

    it('should set interval timer', () => {
      const svc = createService();
      svc.start();
      expect(svc.isRunning()).toBe(true);
      svc.stop();
    });

    it('should do nothing when disabled', () => {
      const svc = createService({ config: { enabled: false } });
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      expect(svc.isRunning()).toBe(false);
      expect(mockVarCalc.calculate).not.toHaveBeenCalled();
    });

    it('should do nothing when already started', () => {
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      mockVarCalc.calculate.mockClear();

      // Second start should be a no-op
      svc.start();
      expect(mockVarCalc.calculate).not.toHaveBeenCalled();
      svc.stop();
    });
  });

  // ── stop() ──────────────────────────────────────────────────────────
  describe('stop()', () => {
    it('should clear the timer', () => {
      const svc = createService();
      svc.start();
      expect(svc.isRunning()).toBe(true);

      svc.stop();
      expect(svc.isRunning()).toBe(false);
    });

    it('should prevent further updates after stop', () => {
      const svc = createService({ config: { updateIntervalMs: 1000 } });
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      mockVarCalc.calculate.mockClear();

      svc.stop();
      vi.advanceTimersByTime(5000);
      expect(mockVarCalc.calculate).not.toHaveBeenCalled();
    });

    it('should be safe to call stop when not running', () => {
      const svc = createService();
      expect(() => svc.stop()).not.toThrow();
    });
  });

  // ── update() ────────────────────────────────────────────────────────
  describe('update()', () => {
    it('should produce null var and null analytics with no providers', () => {
      const svc = createService();
      svc.update();
      const snap = svc.getLatest();
      expect(snap).not.toBeNull();
      expect(snap!.var).toBeNull();
      expect(snap!.analytics).toBeNull();
      expect(snap!.positions).toEqual([]);
    });

    it('should calculate VaR when positions are provided', () => {
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);
      svc.update();

      expect(mockVarCalc.calculate).toHaveBeenCalledWith(samplePositions);
      const snap = svc.getLatest();
      expect(snap!.var).toEqual(sampleVaRResult);
    });

    it('should not calculate VaR when positions array is empty', () => {
      const svc = createService();
      svc.setPositionProvider(() => []);
      svc.update();

      expect(mockVarCalc.calculate).not.toHaveBeenCalled();
      expect(svc.getLatest()!.var).toBeNull();
    });

    it('should calculate analytics when analyticsData is provided', () => {
      const svc = createService();
      svc.setAnalyticsDataProvider(() => sampleAnalyticsData);
      svc.update();

      expect(mockPortfolioAnalytics.calculate).toHaveBeenCalledWith(
        sampleAnalyticsData.dailyReturns,
        sampleAnalyticsData.equityCurve,
        sampleAnalyticsData.tradePnls,
      );
      const snap = svc.getLatest();
      expect(snap!.analytics).toEqual(sampleAnalytics);
    });

    it('should not calculate analytics when dailyReturns is empty', () => {
      const svc = createService();
      svc.setAnalyticsDataProvider(() => ({
        dailyReturns: [],
        equityCurve: [],
        tradePnls: [],
      }));
      svc.update();

      expect(mockPortfolioAnalytics.calculate).not.toHaveBeenCalled();
      expect(svc.getLatest()!.analytics).toBeNull();
    });

    it('should emit event via EventBus', () => {
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);
      svc.update();

      expect(mockEventBus.emitSync).toHaveBeenCalledTimes(1);
      expect(mockEventBus.emitSync).toHaveBeenCalledWith(
        'risk:analytics:updated',
        expect.objectContaining({
          var: sampleVaRResult,
          positions: samplePositions,
        }),
      );
    });

    it('should not emit when no EventBus is provided', () => {
      const svc = createService({ useEventBus: false });
      svc.update();
      expect(mockEventBus.emitSync).not.toHaveBeenCalled();
    });

    it('should record timestamp in snapshot', () => {
      vi.setSystemTime(new Date('2026-01-15T12:00:00Z'));
      const svc = createService();
      svc.update();
      expect(svc.getLatest()!.timestamp).toBe(new Date('2026-01-15T12:00:00Z').getTime());
    });

    it('should handle VaR calculation errors gracefully', () => {
      mockVarCalc.calculate.mockImplementationOnce(() => {
        throw new Error('VaR computation failed');
      });
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);

      expect(() => svc.update()).not.toThrow();
      expect(svc.getLatest()!.var).toBeNull();
    });

    it('should handle analytics calculation errors gracefully', () => {
      mockPortfolioAnalytics.calculate.mockImplementationOnce(() => {
        throw new Error('Analytics computation failed');
      });
      const svc = createService();
      svc.setAnalyticsDataProvider(() => sampleAnalyticsData);

      expect(() => svc.update()).not.toThrow();
      expect(svc.getLatest()!.analytics).toBeNull();
    });

    it('should calculate both VaR and analytics when both providers set', () => {
      const svc = createService();
      svc.setPositionProvider(() => samplePositions);
      svc.setAnalyticsDataProvider(() => sampleAnalyticsData);
      svc.update();

      const snap = svc.getLatest();
      expect(snap!.var).toEqual(sampleVaRResult);
      expect(snap!.analytics).toEqual(sampleAnalytics);
    });
  });

  // ── getLatest() ─────────────────────────────────────────────────────
  describe('getLatest()', () => {
    it('should return null before first update', () => {
      const svc = createService();
      expect(svc.getLatest()).toBeNull();
    });

    it('should return snapshot after update', () => {
      const svc = createService();
      svc.update();
      const snap = svc.getLatest();
      expect(snap).not.toBeNull();
      expect(snap).toHaveProperty('timestamp');
      expect(snap).toHaveProperty('var');
      expect(snap).toHaveProperty('analytics');
      expect(snap).toHaveProperty('positions');
    });
  });

  // ── setPositionProvider / setAnalyticsDataProvider ───────────────────
  describe('providers', () => {
    it('setPositionProvider wires correctly', () => {
      const svc = createService();
      const provider = vi.fn().mockReturnValue(samplePositions);
      svc.setPositionProvider(provider);
      svc.update();
      expect(provider).toHaveBeenCalledTimes(1);
      expect(svc.getLatest()!.positions).toEqual(samplePositions);
    });

    it('setAnalyticsDataProvider wires correctly', () => {
      const svc = createService();
      const provider = vi.fn().mockReturnValue(sampleAnalyticsData);
      svc.setAnalyticsDataProvider(provider);
      svc.update();
      expect(provider).toHaveBeenCalledTimes(1);
      expect(mockPortfolioAnalytics.calculate).toHaveBeenCalled();
    });
  });

  // ── isRunning() ─────────────────────────────────────────────────────
  describe('isRunning()', () => {
    it('should return false before start', () => {
      const svc = createService();
      expect(svc.isRunning()).toBe(false);
    });

    it('should return true after start', () => {
      const svc = createService();
      svc.start();
      expect(svc.isRunning()).toBe(true);
      svc.stop();
    });

    it('should return false after stop', () => {
      const svc = createService();
      svc.start();
      svc.stop();
      expect(svc.isRunning()).toBe(false);
    });
  });

  // ── Multiple updates ────────────────────────────────────────────────
  describe('multiple updates', () => {
    it('should overwrite snapshot on subsequent updates', () => {
      const svc = createService();
      vi.setSystemTime(new Date('2026-01-15T12:00:00Z'));
      svc.update();
      const first = svc.getLatest()!.timestamp;

      vi.setSystemTime(new Date('2026-01-15T12:01:00Z'));
      svc.update();
      const second = svc.getLatest()!.timestamp;

      expect(second).toBeGreaterThan(first);
    });
  });

  // ── Timer fires periodically ────────────────────────────────────────
  describe('periodic timer', () => {
    it('should fire at the configured interval', () => {
      const svc = createService({ config: { updateIntervalMs: 2000 } });
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      // 1 call from immediate update
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(2000);
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(2000);
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(3);
      svc.stop();
    });

    it('should not fire after stop even if time elapses', () => {
      const svc = createService({ config: { updateIntervalMs: 1000 } });
      svc.setPositionProvider(() => samplePositions);
      svc.start();
      mockVarCalc.calculate.mockClear();

      svc.stop();
      vi.advanceTimersByTime(10_000);
      expect(mockVarCalc.calculate).not.toHaveBeenCalled();
    });
  });

  // ── Restart ─────────────────────────────────────────────────────────
  describe('restart', () => {
    it('should allow stop then start again', () => {
      const svc = createService({ config: { updateIntervalMs: 1000 } });
      svc.setPositionProvider(() => samplePositions);

      svc.start();
      expect(svc.isRunning()).toBe(true);

      svc.stop();
      expect(svc.isRunning()).toBe(false);

      mockVarCalc.calculate.mockClear();
      svc.start();
      expect(svc.isRunning()).toBe(true);
      // Immediate update fires on restart
      expect(mockVarCalc.calculate).toHaveBeenCalledTimes(1);
      svc.stop();
    });
  });
});
