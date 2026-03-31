import { describe, it, expect, beforeEach } from 'vitest';
import { AdaptiveThrottle } from '../engine/adaptive-throttle';

describe('AdaptiveThrottle', () => {
  let throttle: AdaptiveThrottle;

  beforeEach(() => {
    throttle = new AdaptiveThrottle();
  });

  describe('initial state (no trades)', () => {
    it('returns positionScale 1.0 when no trades recorded', () => {
      expect(throttle.getPositionScale()).toBe(1.0);
    });

    it('returns frequencyScale 1.0 when no trades recorded', () => {
      expect(throttle.getFrequencyScale()).toBe(1.0);
    });

    it('shouldTrade returns true when no trades recorded', () => {
      expect(throttle.shouldTrade()).toBe(true);
    });

    it('getStatus reports winRate 0 and isPaused false', () => {
      const status = throttle.getStatus();
      expect(status.winRate).toBe(0);
      expect(status.consecutiveLosses).toBe(0);
      expect(status.positionScale).toBe(1.0);
      expect(status.frequencyScale).toBe(1.0);
      expect(status.isPaused).toBe(false);
    });
  });

  describe('win rate tiers', () => {
    it('100% winRate: positionScale=1.0, frequencyScale=1.0', () => {
      // Record 10 wins
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(100);
      }
      expect(throttle.getPositionScale()).toBe(1.0);
      expect(throttle.getFrequencyScale()).toBe(1.0);
      expect(throttle.shouldTrade()).toBe(true);
    });

    it('50% winRate: positionScale=0.7, frequencyScale=0.5', () => {
      // Record 5 wins then 5 losses
      for (let i = 0; i < 5; i++) {
        throttle.recordTradeResult(100);
      }
      for (let i = 0; i < 5; i++) {
        throttle.recordTradeResult(-50);
      }
      const status = throttle.getStatus();
      expect(status.winRate).toBe(0.5);
      // But we have 5 consecutive losses, so position scale is affected
      // winRate 50% -> base scale 0.7, consecutive losses 5 -> * 0.25
      expect(throttle.getPositionScale()).toBe(0.7 * 0.25);
      expect(throttle.getFrequencyScale()).toBe(0.5);
    });

    it('50% winRate without consecutive losses: positionScale=0.7', () => {
      // Interleave wins and losses: W L W L W L W L W L
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(i % 2 === 0 ? 100 : -50);
      }
      // Last trade is a loss, so consecutiveLosses = 1
      // winRate = 5/10 = 0.5
      expect(throttle.getPositionScale()).toBe(0.7);
      expect(throttle.getFrequencyScale()).toBe(0.5);
    });

    it('25% winRate: positionScale=0.3, frequencyScale=0.25', () => {
      // 5 wins, 15 losses (interleaved to avoid consecutive loss penalty)
      // W L L L W L L L W L L L W L L L W L L L -> 5/20 = 25%
      for (let i = 0; i < 20; i++) {
        throttle.recordTradeResult(i % 4 === 0 ? 100 : -50);
      }
      // Last trade is a loss, consecutiveLosses = 3 -> scale * 0.5
      // winRate = 5/20 = 0.25, base scale = 0.3
      expect(throttle.getPositionScale()).toBe(0.3 * 0.5);
      expect(throttle.getFrequencyScale()).toBe(0.25);
    });

    it('25% winRate without consecutive losses: positionScale=0.3', () => {
      // 5 wins, 15 losses, end with a win so consecutive losses = 0
      for (let i = 0; i < 19; i++) {
        throttle.recordTradeResult(i % 4 === 0 ? 100 : -50);
      }
      throttle.recordTradeResult(100); // end on a win
      // winRate = 6/20 = 0.30, which is >= 0.2 and < 0.4 -> scale 0.3
      expect(throttle.getPositionScale()).toBe(0.3);
      expect(throttle.getFrequencyScale()).toBe(0.25);
    });

    it('0% winRate: shouldTrade returns false', () => {
      // Record 10 losses
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(-50);
      }
      expect(throttle.getPositionScale()).toBe(0.0);
      expect(throttle.getFrequencyScale()).toBe(0.0);
      expect(throttle.shouldTrade()).toBe(false);
    });

    it('boundary: winRate exactly 60% uses 0.7 tier (not > 0.6)', () => {
      // 6 wins, 4 losses, ending on a win
      for (let i = 0; i < 4; i++) {
        throttle.recordTradeResult(-50);
      }
      for (let i = 0; i < 6; i++) {
        throttle.recordTradeResult(100);
      }
      // winRate = 6/10 = 0.6, which is NOT > 0.6
      expect(throttle.getFrequencyScale()).toBe(0.5);
      expect(throttle.getPositionScale()).toBe(0.7);
    });

    it('boundary: winRate exactly 40% uses 0.7 tier', () => {
      // 4 wins, 6 losses, ending on a win
      for (let i = 0; i < 6; i++) {
        throttle.recordTradeResult(-50);
      }
      for (let i = 0; i < 4; i++) {
        throttle.recordTradeResult(100);
      }
      // winRate = 4/10 = 0.4, which is >= 0.4
      expect(throttle.getPositionScale()).toBe(0.7);
      expect(throttle.getFrequencyScale()).toBe(0.5);
    });

    it('boundary: winRate exactly 20% uses 0.3 tier', () => {
      // 2 wins, 8 losses, ending on a win
      for (let i = 0; i < 8; i++) {
        throttle.recordTradeResult(-50);
      }
      for (let i = 0; i < 2; i++) {
        throttle.recordTradeResult(100);
      }
      // winRate = 2/10 = 0.2, which is >= 0.2
      expect(throttle.getPositionScale()).toBe(0.3);
      expect(throttle.getFrequencyScale()).toBe(0.25);
    });
  });

  describe('consecutive loss adjustments', () => {
    it('3 consecutive losses: position scale halved', () => {
      // Start with enough wins to keep winRate in 40-60% range
      for (let i = 0; i < 7; i++) {
        throttle.recordTradeResult(100);
      }
      // 3 consecutive losses
      for (let i = 0; i < 3; i++) {
        throttle.recordTradeResult(-50);
      }
      // winRate = 7/10 = 70% -> base scale 1.0, * 0.5 = 0.5
      expect(throttle.getPositionScale()).toBe(1.0 * 0.5);
    });

    it('5 consecutive losses: position scale quartered', () => {
      for (let i = 0; i < 15; i++) {
        throttle.recordTradeResult(100);
      }
      for (let i = 0; i < 5; i++) {
        throttle.recordTradeResult(-50);
      }
      // winRate = 15/20 = 75% -> base scale 1.0, * 0.25 = 0.25
      expect(throttle.getPositionScale()).toBe(1.0 * 0.25);
    });

    it('8+ consecutive losses: paused (returns 0.0)', () => {
      for (let i = 0; i < 20; i++) {
        throttle.recordTradeResult(100);
      }
      for (let i = 0; i < 8; i++) {
        throttle.recordTradeResult(-50);
      }
      // Consecutive loss limit reached: return 0.0 regardless of winRate
      expect(throttle.getPositionScale()).toBe(0.0);
      expect(throttle.shouldTrade()).toBe(false);
    });

    it('10 consecutive losses (above limit): still paused', () => {
      for (let i = 0; i < 20; i++) {
        throttle.recordTradeResult(100);
      }
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(-50);
      }
      expect(throttle.getPositionScale()).toBe(0.0);
    });

    it('a single win resets consecutive losses', () => {
      for (let i = 0; i < 15; i++) {
        throttle.recordTradeResult(100);
      }
      for (let i = 0; i < 4; i++) {
        throttle.recordTradeResult(-50);
      }
      // 4 consecutive losses -> scale * 0.5
      expect(throttle.getPositionScale()).toBe(1.0 * 0.5);

      // A win resets consecutive losses
      throttle.recordTradeResult(100);
      // winRate = 16/20 = 80% -> base scale 1.0, no consecutive loss penalty
      expect(throttle.getPositionScale()).toBe(1.0);
      expect(throttle.getStatus().consecutiveLosses).toBe(0);
    });
  });

  describe('sliding window', () => {
    it('old trades drop off after windowSize exceeded', () => {
      const smallThrottle = new AdaptiveThrottle({ windowSize: 10 });

      // Record 10 losses
      for (let i = 0; i < 10; i++) {
        smallThrottle.recordTradeResult(-50);
      }
      expect(smallThrottle.getPositionScale()).toBe(0.0);
      expect(smallThrottle.shouldTrade()).toBe(false);

      // Now record 10 wins -- the old losses should drop off
      for (let i = 0; i < 10; i++) {
        smallThrottle.recordTradeResult(100);
      }
      // Window now contains only 10 wins
      expect(smallThrottle.getPositionScale()).toBe(1.0);
      expect(smallThrottle.shouldTrade()).toBe(true);
    });

    it('default window size is 50', () => {
      // Record 50 trades (all wins), then one more
      for (let i = 0; i < 51; i++) {
        throttle.recordTradeResult(100);
      }
      const status = throttle.getStatus();
      expect(status.winRate).toBe(1.0);
    });
  });

  describe('custom configuration', () => {
    it('respects custom consecutiveLossLimit', () => {
      const custom = new AdaptiveThrottle({ consecutiveLossLimit: 3 });

      // Record enough wins to keep winRate high
      for (let i = 0; i < 20; i++) {
        custom.recordTradeResult(100);
      }
      // 3 consecutive losses should now trigger pause
      for (let i = 0; i < 3; i++) {
        custom.recordTradeResult(-50);
      }
      expect(custom.getPositionScale()).toBe(0.0);
      expect(custom.shouldTrade()).toBe(false);
    });

    it('respects custom windowSize', () => {
      const custom = new AdaptiveThrottle({ windowSize: 5 });

      // Record 5 losses then 5 wins
      for (let i = 0; i < 5; i++) {
        custom.recordTradeResult(-50);
      }
      for (let i = 0; i < 5; i++) {
        custom.recordTradeResult(100);
      }
      // Window only holds last 5 trades (all wins)
      expect(custom.getPositionScale()).toBe(1.0);
    });
  });

  describe('reset()', () => {
    it('clears all state', () => {
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(-50);
      }
      expect(throttle.shouldTrade()).toBe(false);

      throttle.reset();

      expect(throttle.getPositionScale()).toBe(1.0);
      expect(throttle.getFrequencyScale()).toBe(1.0);
      expect(throttle.shouldTrade()).toBe(true);
      expect(throttle.getStatus().consecutiveLosses).toBe(0);
      expect(throttle.getStatus().winRate).toBe(0);
    });
  });

  describe('getStatus()', () => {
    it('returns correct values after mixed trades', () => {
      // 7 wins, 3 losses (ending on loss)
      for (let i = 0; i < 7; i++) {
        throttle.recordTradeResult(100);
      }
      for (let i = 0; i < 3; i++) {
        throttle.recordTradeResult(-50);
      }

      const status = throttle.getStatus();
      expect(status.winRate).toBe(0.7);
      expect(status.consecutiveLosses).toBe(3);
      expect(status.positionScale).toBe(1.0 * 0.5); // >60% base * 3 consec losses
      expect(status.frequencyScale).toBe(1.0); // >60%
      expect(status.isPaused).toBe(false);
    });

    it('shows isPaused when fully paused', () => {
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(-50);
      }
      const status = throttle.getStatus();
      expect(status.isPaused).toBe(true);
    });
  });

  describe('edge cases', () => {
    it('pnl of exactly 0 counts as a win', () => {
      for (let i = 0; i < 10; i++) {
        throttle.recordTradeResult(0);
      }
      // 10/10 = 100% winRate
      expect(throttle.getPositionScale()).toBe(1.0);
      expect(throttle.getStatus().consecutiveLosses).toBe(0);
    });

    it('single trade win', () => {
      throttle.recordTradeResult(100);
      expect(throttle.getPositionScale()).toBe(1.0);
      expect(throttle.getFrequencyScale()).toBe(1.0);
    });

    it('single trade loss', () => {
      throttle.recordTradeResult(-100);
      // winRate = 0/1 = 0%, but only 1 consecutive loss
      expect(throttle.getPositionScale()).toBe(0.0); // winRate < 20% -> paused
      expect(throttle.getFrequencyScale()).toBe(0.0);
      expect(throttle.shouldTrade()).toBe(false);
    });
  });
});
