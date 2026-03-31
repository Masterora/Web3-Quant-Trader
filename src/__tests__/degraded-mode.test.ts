import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DegradedModeManager, DegradedReason } from '../engine/degraded-mode';
import { EventBus } from '../core/event-bus';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

describe('DegradedModeManager', () => {
  let manager: DegradedModeManager;

  beforeEach(() => {
    manager = new DegradedModeManager();
  });

  describe('initial state', () => {
    it('no degradation is active', () => {
      expect(manager.isActive()).toBe(false);
      expect(manager.getActiveStates()).toEqual([]);
    });

    it('canOpenPosition returns true', () => {
      expect(manager.canOpenPosition()).toBe(true);
    });

    it('canClosePosition returns true', () => {
      expect(manager.canClosePosition()).toBe(true);
    });
  });

  describe('failure thresholds', () => {
    it('1-2 price feed failures: not yet active', () => {
      manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      expect(manager.isActive()).toBe(false);
      expect(manager.isActive(DegradedReason.PRICE_FEED_FAILURE)).toBe(false);

      manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      expect(manager.isActive()).toBe(false);
    });

    it('3 price feed failures: becomes active', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      expect(manager.isActive()).toBe(true);
      expect(manager.isActive(DegradedReason.PRICE_FEED_FAILURE)).toBe(true);
    });

    it('3 price feed failures: canOpenPosition false, canClosePosition true', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      expect(manager.canOpenPosition()).toBe(false);
      expect(manager.canClosePosition()).toBe(true);
    });

    it('3 exchange failures: becomes active', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE);
      }
      expect(manager.isActive()).toBe(true);
      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE)).toBe(true);
    });

    it('3 exchange failures: canOpenPosition false, canClosePosition false', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE);
      }
      expect(manager.canOpenPosition()).toBe(false);
      expect(manager.canClosePosition()).toBe(false);
    });

    it('4 database failures: not yet active (threshold is 5)', () => {
      for (let i = 0; i < 4; i++) {
        manager.recordFailure(DegradedReason.DATABASE_FAILURE);
      }
      expect(manager.isActive()).toBe(false);
      expect(manager.isActive(DegradedReason.DATABASE_FAILURE)).toBe(false);
    });

    it('5 database failures: becomes active', () => {
      for (let i = 0; i < 5; i++) {
        manager.recordFailure(DegradedReason.DATABASE_FAILURE);
      }
      expect(manager.isActive()).toBe(true);
      expect(manager.isActive(DegradedReason.DATABASE_FAILURE)).toBe(true);
    });

    it('database failure does not block opening/closing positions', () => {
      for (let i = 0; i < 5; i++) {
        manager.recordFailure(DegradedReason.DATABASE_FAILURE);
      }
      expect(manager.canOpenPosition()).toBe(true);
      expect(manager.canClosePosition()).toBe(true);
    });
  });

  describe('recovery', () => {
    it('resets state after recovery', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      expect(manager.isActive(DegradedReason.PRICE_FEED_FAILURE)).toBe(true);

      manager.recordRecovery(DegradedReason.PRICE_FEED_FAILURE);

      expect(manager.isActive(DegradedReason.PRICE_FEED_FAILURE)).toBe(false);
      expect(manager.isActive()).toBe(false);
      expect(manager.canOpenPosition()).toBe(true);
    });

    it('getState returns undefined after recovery', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      expect(manager.getState(DegradedReason.PRICE_FEED_FAILURE)).toBeDefined();

      manager.recordRecovery(DegradedReason.PRICE_FEED_FAILURE);
      expect(manager.getState(DegradedReason.PRICE_FEED_FAILURE)).toBeUndefined();
    });

    it('recovery of non-active state is a no-op', () => {
      // Should not throw
      manager.recordRecovery(DegradedReason.PRICE_FEED_FAILURE);
      expect(manager.isActive()).toBe(false);
    });
  });

  describe('multiple degradations', () => {
    it('can have multiple active degradations independently', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE);
      }

      expect(manager.isActive(DegradedReason.PRICE_FEED_FAILURE)).toBe(true);
      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE)).toBe(true);
      expect(manager.getActiveStates()).toHaveLength(2);
    });

    it('recovering one does not affect the other', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE);
      }

      manager.recordRecovery(DegradedReason.PRICE_FEED_FAILURE);

      expect(manager.isActive(DegradedReason.PRICE_FEED_FAILURE)).toBe(false);
      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE)).toBe(true);
      expect(manager.isActive()).toBe(true);
    });
  });

  describe('exchange-specific degradation', () => {
    it('degraded for binance does not affect okx', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE, 'binance');
      }

      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE, 'binance')).toBe(true);
      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE, 'okx')).toBe(false);
      expect(manager.canOpenPosition('binance')).toBe(false);
      expect(manager.canOpenPosition('okx')).toBe(true);
      expect(manager.canClosePosition('binance')).toBe(false);
      expect(manager.canClosePosition('okx')).toBe(true);
    });

    it('exchange-specific recovery does not affect other exchanges', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE, 'binance');
      }
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE, 'okx');
      }

      manager.recordRecovery(DegradedReason.EXCHANGE_UNREACHABLE, 'binance');

      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE, 'binance')).toBe(false);
      expect(manager.isActive(DegradedReason.EXCHANGE_UNREACHABLE, 'okx')).toBe(true);
    });

    it('general (no exchange) degradation affects all exchanges', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }

      // General degradation blocks all exchanges
      expect(manager.canOpenPosition('binance')).toBe(false);
      expect(manager.canOpenPosition('okx')).toBe(false);
      expect(manager.canOpenPosition()).toBe(false);
    });
  });

  describe('clearAll', () => {
    it('resets everything', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE, 'binance');
      }
      for (let i = 0; i < 5; i++) {
        manager.recordFailure(DegradedReason.DATABASE_FAILURE);
      }

      expect(manager.getActiveStates()).toHaveLength(3);

      manager.clearAll();

      expect(manager.isActive()).toBe(false);
      expect(manager.getActiveStates()).toEqual([]);
      expect(manager.canOpenPosition()).toBe(true);
      expect(manager.canClosePosition()).toBe(true);
    });
  });

  describe('getState', () => {
    it('returns state with correct failure count', () => {
      manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);

      const state = manager.getState(DegradedReason.PRICE_FEED_FAILURE);
      expect(state).toBeDefined();
      expect(state!.failureCount).toBe(2);
      expect(state!.reason).toBe(DegradedReason.PRICE_FEED_FAILURE);
      expect(state!.active).toBe(false);
      expect(state!.firstFailureAt).toBeGreaterThan(0);
      expect(state!.lastFailureAt).toBeGreaterThanOrEqual(state!.firstFailureAt);
    });

    it('returns undefined for unknown reason', () => {
      expect(manager.getState(DegradedReason.PRICE_FEED_FAILURE)).toBeUndefined();
    });

    it('returns a copy (not a reference to internal state)', () => {
      manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      const state = manager.getState(DegradedReason.PRICE_FEED_FAILURE);
      state!.failureCount = 999;

      const state2 = manager.getState(DegradedReason.PRICE_FEED_FAILURE);
      expect(state2!.failureCount).toBe(1);
    });
  });

  describe('getActiveStates', () => {
    it('returns all active states', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE);
      }
      // Database not at threshold yet
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.DATABASE_FAILURE);
      }

      const active = manager.getActiveStates();
      expect(active).toHaveLength(2);
      expect(active.map(s => s.reason)).toContain(DegradedReason.PRICE_FEED_FAILURE);
      expect(active.map(s => s.reason)).toContain(DegradedReason.EXCHANGE_UNREACHABLE);
    });

    it('returns copies of states', () => {
      for (let i = 0; i < 3; i++) {
        manager.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      const active = manager.getActiveStates();
      active[0].failureCount = 999;

      const active2 = manager.getActiveStates();
      expect(active2[0].failureCount).toBe(3);
    });
  });

  describe('EventBus integration', () => {
    let eventBus: EventBus;
    let managerWithBus: DegradedModeManager;

    beforeEach(() => {
      eventBus = new EventBus();
      managerWithBus = new DegradedModeManager({}, eventBus);
    });

    it('emits DEGRADED_MODE_ENTERED when threshold crossed', async () => {
      const handler = vi.fn();
      eventBus.on('DEGRADED_MODE_ENTERED', handler);

      for (let i = 0; i < 3; i++) {
        managerWithBus.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }

      // EventBus.emit is async, give it a tick
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith({
        reason: DegradedReason.PRICE_FEED_FAILURE,
        exchange: undefined,
        failureCount: 3,
      });
    });

    it('does not emit DEGRADED_MODE_ENTERED before threshold', async () => {
      const handler = vi.fn();
      eventBus.on('DEGRADED_MODE_ENTERED', handler);

      managerWithBus.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      managerWithBus.recordFailure(DegradedReason.PRICE_FEED_FAILURE);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(handler).not.toHaveBeenCalled();
    });

    it('emits DEGRADED_MODE_ENTERED only once (not on subsequent failures)', async () => {
      const handler = vi.fn();
      eventBus.on('DEGRADED_MODE_ENTERED', handler);

      for (let i = 0; i < 5; i++) {
        managerWithBus.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('emits DEGRADED_MODE_EXITED on recovery', async () => {
      const handler = vi.fn();
      eventBus.on('DEGRADED_MODE_EXITED', handler);

      for (let i = 0; i < 3; i++) {
        managerWithBus.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      managerWithBus.recordRecovery(DegradedReason.PRICE_FEED_FAILURE);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith({
        reason: DegradedReason.PRICE_FEED_FAILURE,
        exchange: undefined,
      });
    });

    it('does not emit DEGRADED_MODE_EXITED if state was not active', async () => {
      const handler = vi.fn();
      eventBus.on('DEGRADED_MODE_EXITED', handler);

      // Record only 1 failure (not active) then recover
      managerWithBus.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      managerWithBus.recordRecovery(DegradedReason.PRICE_FEED_FAILURE);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(handler).not.toHaveBeenCalled();
    });

    it('emits exchange-specific events', async () => {
      const enterHandler = vi.fn();
      const exitHandler = vi.fn();
      eventBus.on('DEGRADED_MODE_ENTERED', enterHandler);
      eventBus.on('DEGRADED_MODE_EXITED', exitHandler);

      for (let i = 0; i < 3; i++) {
        managerWithBus.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE, 'binance');
      }
      managerWithBus.recordRecovery(DegradedReason.EXCHANGE_UNREACHABLE, 'binance');

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(enterHandler).toHaveBeenCalledWith({
        reason: DegradedReason.EXCHANGE_UNREACHABLE,
        exchange: 'binance',
        failureCount: 3,
      });
      expect(exitHandler).toHaveBeenCalledWith({
        reason: DegradedReason.EXCHANGE_UNREACHABLE,
        exchange: 'binance',
      });
    });
  });

  describe('custom thresholds', () => {
    it('respects custom priceFeedFailureThreshold', () => {
      const custom = new DegradedModeManager({ priceFeedFailureThreshold: 5 });
      for (let i = 0; i < 4; i++) {
        custom.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      }
      expect(custom.isActive()).toBe(false);

      custom.recordFailure(DegradedReason.PRICE_FEED_FAILURE);
      expect(custom.isActive()).toBe(true);
    });

    it('respects custom exchangeFailureThreshold', () => {
      const custom = new DegradedModeManager({ exchangeFailureThreshold: 1 });
      custom.recordFailure(DegradedReason.EXCHANGE_UNREACHABLE);
      expect(custom.isActive()).toBe(true);
    });

    it('respects custom databaseFailureThreshold', () => {
      const custom = new DegradedModeManager({ databaseFailureThreshold: 2 });
      custom.recordFailure(DegradedReason.DATABASE_FAILURE);
      expect(custom.isActive()).toBe(false);

      custom.recordFailure(DegradedReason.DATABASE_FAILURE);
      expect(custom.isActive()).toBe(true);
    });
  });
});
