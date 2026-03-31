import { describe, it, expect, beforeEach } from 'vitest';
import { RiskBudgetManager } from '../risk/risk-budget';

describe('RiskBudgetManager', () => {
  let manager: RiskBudgetManager;

  beforeEach(() => {
    manager = new RiskBudgetManager();
  });

  // ─── setVolatilities ──────────────────────────────────────────────────

  describe('setVolatilities', () => {
    it('creates allocations for each asset', () => {
      manager.setVolatilities([
        { name: 'BTC', volatility: 0.6 },
        { name: 'ETH', volatility: 0.8 },
        { name: 'SOL', volatility: 1.0 },
      ]);
      const allocs = manager.getAllocations();
      expect(allocs.length).toBe(3);
      expect(allocs.map(a => a.name).sort()).toEqual(['BTC', 'ETH', 'SOL']);
    });

    it('updates volatility for existing assets', () => {
      manager.setVolatilities([{ name: 'BTC', volatility: 0.6 }]);
      manager.setVolatilities([{ name: 'BTC', volatility: 0.9 }]);
      const allocs = manager.getAllocations();
      expect(allocs.length).toBe(1);
      expect(allocs[0].volatility).toBe(0.9);
    });
  });

  // ─── equal_risk method ────────────────────────────────────────────────

  describe('equal_risk method', () => {
    it('higher vol assets get lower weight', () => {
      manager.setVolatilities([
        { name: 'LOW_VOL', volatility: 0.2 },
        { name: 'HIGH_VOL', volatility: 0.8 },
      ]);
      const weights = manager.getTargetWeights();
      expect(weights.get('LOW_VOL')!).toBeGreaterThan(weights.get('HIGH_VOL')!);
    });

    it('each asset gets equal target risk percent', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.3 },
        { name: 'B', volatility: 0.6 },
        { name: 'C', volatility: 0.9 },
      ]);
      const allocs = manager.getAllocations();
      for (const alloc of allocs) {
        expect(alloc.targetRiskPercent).toBeCloseTo(100 / 3, 5);
      }
    });

    it('weights sum to 1', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.2 },
        { name: 'B', volatility: 0.5 },
        { name: 'C', volatility: 1.0 },
      ]);
      const weights = manager.getTargetWeights();
      let sum = 0;
      for (const [, w] of weights) sum += w;
      expect(sum).toBeCloseTo(1.0, 10);
    });

    it('zero volatility asset gets zero weight', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.5 },
        { name: 'ZERO', volatility: 0 },
      ]);
      const weights = manager.getTargetWeights();
      expect(weights.get('ZERO')).toBe(0);
      expect(weights.get('A')).toBeCloseTo(1.0, 10);
    });
  });

  // ─── inverse_vol method ───────────────────────────────────────────────

  describe('inverse_vol method', () => {
    it('weights are proportional to 1/vol', () => {
      const mgr = new RiskBudgetManager({ method: 'inverse_vol' });
      mgr.setVolatilities([
        { name: 'A', volatility: 0.2 },  // 1/0.2 = 5
        { name: 'B', volatility: 0.5 },  // 1/0.5 = 2
      ]);
      // total inverse vol = 5 + 2 = 7
      const weights = mgr.getTargetWeights();
      expect(weights.get('A')!).toBeCloseTo(5 / 7, 5);
      expect(weights.get('B')!).toBeCloseTo(2 / 7, 5);
    });

    it('target risk percent equals weight * 100', () => {
      const mgr = new RiskBudgetManager({ method: 'inverse_vol' });
      mgr.setVolatilities([
        { name: 'X', volatility: 0.3 },
        { name: 'Y', volatility: 0.6 },
      ]);
      const allocs = mgr.getAllocations();
      for (const alloc of allocs) {
        expect(alloc.targetRiskPercent).toBeCloseTo(alloc.weight * 100, 5);
      }
    });

    it('single asset gets 100% weight', () => {
      const mgr = new RiskBudgetManager({ method: 'inverse_vol' });
      mgr.setVolatilities([{ name: 'ONLY', volatility: 0.5 }]);
      const weights = mgr.getTargetWeights();
      expect(weights.get('ONLY')).toBeCloseTo(1.0, 10);
    });
  });

  // ─── manual method ────────────────────────────────────────────────────

  describe('manual method', () => {
    it('setManualAllocation sets target directly', () => {
      const mgr = new RiskBudgetManager({ method: 'manual' });
      mgr.setVolatilities([
        { name: 'A', volatility: 0.5 },
        { name: 'B', volatility: 0.8 },
      ]);
      mgr.setManualAllocation('A', 60, 0.6);
      mgr.setManualAllocation('B', 40, 0.4);

      const allocs = mgr.getAllocations();
      const a = allocs.find(x => x.name === 'A')!;
      const b = allocs.find(x => x.name === 'B')!;

      expect(a.targetRiskPercent).toBe(60);
      expect(a.weight).toBe(0.6);
      expect(b.targetRiskPercent).toBe(40);
      expect(b.weight).toBe(0.4);
    });

    it('does not auto-recalculate targets', () => {
      const mgr = new RiskBudgetManager({ method: 'manual' });
      mgr.setVolatilities([
        { name: 'A', volatility: 0.5 },
      ]);
      // In manual mode, targetRiskPercent and weight should remain 0
      const allocs = mgr.getAllocations();
      expect(allocs[0].weight).toBe(0);
      expect(allocs[0].targetRiskPercent).toBe(0);
    });
  });

  // ─── updateCurrentRisk ────────────────────────────────────────────────

  describe('updateCurrentRisk', () => {
    it('updates current risk for an existing allocation', () => {
      manager.setVolatilities([{ name: 'BTC', volatility: 0.6 }]);
      manager.updateCurrentRisk('BTC', 35);
      const allocs = manager.getAllocations();
      expect(allocs[0].currentRiskPercent).toBe(35);
    });

    it('does nothing for non-existent allocation', () => {
      manager.setVolatilities([{ name: 'BTC', volatility: 0.6 }]);
      manager.updateCurrentRisk('UNKNOWN', 50);
      // Should not throw, and BTC should be unaffected
      const allocs = manager.getAllocations();
      expect(allocs.length).toBe(1);
      expect(allocs[0].currentRiskPercent).toBe(0);
    });
  });

  // ─── getDriftedAllocations ────────────────────────────────────────────

  describe('getDriftedAllocations', () => {
    it('empty when within threshold', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.5 },
        { name: 'B', volatility: 0.5 },
      ]);
      // equal_risk: target = 50% each
      manager.updateCurrentRisk('A', 52); // drift = 2, threshold default = 5
      manager.updateCurrentRisk('B', 48); // drift = 2
      expect(manager.getDriftedAllocations().length).toBe(0);
    });

    it('returns drifted allocations when exceeding threshold', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.5 },
        { name: 'B', volatility: 0.5 },
      ]);
      // equal_risk: target = 50% each
      manager.updateCurrentRisk('A', 60); // drift = 10 > 5
      manager.updateCurrentRisk('B', 40); // drift = 10 > 5
      const drifted = manager.getDriftedAllocations();
      expect(drifted.length).toBe(2);
    });

    it('only returns allocations exceeding threshold', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.5 },
        { name: 'B', volatility: 0.5 },
      ]);
      manager.updateCurrentRisk('A', 58); // drift = 8 > 5
      manager.updateCurrentRisk('B', 49); // drift = 1 < 5
      const drifted = manager.getDriftedAllocations();
      expect(drifted.length).toBe(1);
      expect(drifted[0].name).toBe('A');
    });

    it('respects custom threshold', () => {
      const mgr = new RiskBudgetManager({ rebalanceThreshold: 10 });
      mgr.setVolatilities([
        { name: 'A', volatility: 0.5 },
        { name: 'B', volatility: 0.5 },
      ]);
      mgr.updateCurrentRisk('A', 58); // drift = |58-50| = 8 < 10
      mgr.updateCurrentRisk('B', 48); // drift = |48-50| = 2 < 10
      expect(mgr.getDriftedAllocations().length).toBe(0);

      mgr.updateCurrentRisk('A', 62); // drift = |62-50| = 12 > 10
      expect(mgr.getDriftedAllocations().length).toBe(1);
    });
  });

  // ─── getTargetWeights ─────────────────────────────────────────────────

  describe('getTargetWeights', () => {
    it('returns weight map', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.3 },
        { name: 'B', volatility: 0.6 },
      ]);
      const weights = manager.getTargetWeights();
      expect(weights.size).toBe(2);
      expect(weights.has('A')).toBe(true);
      expect(weights.has('B')).toBe(true);
    });

    it('returns empty map when no allocations', () => {
      const weights = manager.getTargetWeights();
      expect(weights.size).toBe(0);
    });
  });

  // ─── recordDailyRisk ──────────────────────────────────────────────────

  describe('recordDailyRisk', () => {
    it('tracks cumulative risk and flags exceeded', () => {
      // dailyRiskLimit = 20 / sqrt(252) ~ 1.26
      const limit = manager.getDailyRiskLimit();
      // Record risk that exceeds the daily limit
      const result = manager.recordDailyRisk(limit + 0.1);
      expect(result.exceeded).toBe(true);
      expect(result.used).toBeCloseTo(limit + 0.1, 5);
      expect(result.limit).toBeCloseTo(limit, 5);
    });

    it('not exceeded when within limit', () => {
      const limit = manager.getDailyRiskLimit();
      const result = manager.recordDailyRisk(limit * 0.5);
      expect(result.exceeded).toBe(false);
      expect(result.used).toBeCloseTo(limit * 0.5, 5);
    });

    it('cumulates across multiple calls', () => {
      const limit = manager.getDailyRiskLimit();
      const half = limit * 0.4;

      const r1 = manager.recordDailyRisk(half);
      expect(r1.exceeded).toBe(false);

      const r2 = manager.recordDailyRisk(half);
      expect(r2.exceeded).toBe(false);
      expect(r2.used).toBeCloseTo(half * 2, 5);

      const r3 = manager.recordDailyRisk(half);
      expect(r3.exceeded).toBe(true);
      expect(r3.used).toBeCloseTo(half * 3, 5);
    });
  });

  // ─── resetDaily ───────────────────────────────────────────────────────

  describe('resetDaily', () => {
    it('resets counter to 0', () => {
      manager.recordDailyRisk(1.0);
      manager.resetDaily();
      const result = manager.recordDailyRisk(0.1);
      expect(result.used).toBeCloseTo(0.1, 10);
    });
  });

  // ─── removeAllocation ─────────────────────────────────────────────────

  describe('removeAllocation', () => {
    it('removes and recalculates', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.3 },
        { name: 'B', volatility: 0.6 },
        { name: 'C', volatility: 0.9 },
      ]);
      expect(manager.getAllocations().length).toBe(3);

      const removed = manager.removeAllocation('B');
      expect(removed).toBe(true);
      expect(manager.getAllocations().length).toBe(2);

      // Weights should be recalculated for remaining 2 assets
      const weights = manager.getTargetWeights();
      let sum = 0;
      for (const [, w] of weights) sum += w;
      expect(sum).toBeCloseTo(1.0, 10);
    });

    it('returns false for non-existent allocation', () => {
      manager.setVolatilities([{ name: 'A', volatility: 0.5 }]);
      expect(manager.removeAllocation('NONEXISTENT')).toBe(false);
    });
  });

  // ─── clear ────────────────────────────────────────────────────────────

  describe('clear', () => {
    it('removes all allocations', () => {
      manager.setVolatilities([
        { name: 'A', volatility: 0.3 },
        { name: 'B', volatility: 0.6 },
      ]);
      manager.recordDailyRisk(0.5);
      manager.clear();
      expect(manager.getAllocations().length).toBe(0);
      // Daily risk should also be reset
      const result = manager.recordDailyRisk(0.1);
      expect(result.used).toBeCloseTo(0.1, 10);
    });
  });

  // ─── getDailyRiskLimit ────────────────────────────────────────────────

  describe('getDailyRiskLimit', () => {
    it('correct annualized to daily conversion', () => {
      // Default totalRiskBudget = 20
      // dailyLimit = 20 / sqrt(252)
      const expected = 20 / Math.sqrt(252);
      expect(manager.getDailyRiskLimit()).toBeCloseTo(expected, 10);
    });

    it('custom total risk budget', () => {
      const mgr = new RiskBudgetManager({ totalRiskBudget: 30 });
      const expected = 30 / Math.sqrt(252);
      expect(mgr.getDailyRiskLimit()).toBeCloseTo(expected, 10);
    });
  });

  // ─── getTotalRiskBudget ───────────────────────────────────────────────

  describe('getTotalRiskBudget', () => {
    it('returns default budget', () => {
      expect(manager.getTotalRiskBudget()).toBe(20);
    });

    it('returns custom budget', () => {
      const mgr = new RiskBudgetManager({ totalRiskBudget: 15 });
      expect(mgr.getTotalRiskBudget()).toBe(15);
    });
  });
});
