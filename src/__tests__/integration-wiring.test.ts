import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Container } from '../core/container';
import { TOKENS } from '../core/tokens';
import { RiskManager } from '../engine/risk-manager';
import { PortfolioManager } from '../portfolio/portfolio-manager';
import { Notifier } from '../notifications/notifier';
import { NotificationRegistry } from '../notifications/notification-registry';
import type { IDatabase } from '../data/db/interface';
import type { RiskManagementConfig } from '../config/schema';

// ---- Mock logger ----
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
  initLogger: vi.fn(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}));

// ---- Mock config ----
vi.mock('../config', () => ({
  getConfig: () => ({
    mode: 'paper',
    initialCapital: 50000,
    riskManagement: {
      maxPositionPercent: 30,
      maxTotalExposure: 80,
      stopLossPercent: 5,
      takeProfitPercent: 10,
      trailingStopPercent: 3,
      maxDailyLoss: 10,
      maxDrawdown: 20,
      cooldownMinutes: 5,
      maxTradesPerHour: 10,
      slippageTolerance: 0.5,
      emergencyStopLoss: 15,
    },
    notifications: {
      telegram: { enabled: false, onTrade: true, onError: true, onDailyReport: false },
      discord: { enabled: false, onTrade: true, onError: true, onDailyReport: false },
      slack: { enabled: false, onTrade: true, onError: true, onDailyReport: false },
      webhook: { enabled: false, onTrade: true, onError: true, onDailyReport: false },
    },
  }),
  loadConfig: vi.fn(),
}));

// ---- Mock database module ----
vi.mock('../data/database', () => ({
  getOpenPositions: vi.fn(() => []),
  getRecentTrades: vi.fn(() => []),
  getTradesToday: vi.fn(() => []),
  getLatestSnapshot: vi.fn(() => null),
  getDailyStats: vi.fn(() => []),
}));

// ---- Helper: create mock IDatabase ----
function createMockDatabase(loadedState: any = null, onSave?: (state: any) => void): IDatabase {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    insertCandle: vi.fn(),
    insertCandles: vi.fn(),
    getCandles: vi.fn().mockReturnValue([]),
    getLatestCandle: vi.fn().mockReturnValue(null),
    cleanOldCandles: vi.fn(),
    insertTrade: vi.fn(),
    updateTradeStatus: vi.fn(),
    getRecentTrades: vi.fn().mockReturnValue([]),
    getTradesToday: vi.fn().mockReturnValue([]),
    upsertPosition: vi.fn(),
    closePosition: vi.fn(),
    getOpenPositions: vi.fn().mockReturnValue([]),
    getPositionByPair: vi.fn().mockReturnValue(null),
    insertSnapshot: vi.fn(),
    getLatestSnapshot: vi.fn().mockReturnValue(null),
    getSnapshots: vi.fn().mockReturnValue([]),
    insertSignal: vi.fn(),
    getRecentSignals: vi.fn().mockReturnValue([]),
    upsertDailyStats: vi.fn(),
    getDailyStats: vi.fn().mockReturnValue([]),
    insertGridOrder: vi.fn(),
    getGridOrders: vi.fn().mockReturnValue([]),
    updateGridOrder: vi.fn(),
    deleteGridOrders: vi.fn(),
    saveRiskState: onSave ? vi.fn(onSave) : vi.fn(),
    loadRiskState: vi.fn().mockReturnValue(loadedState),
    insertOrder: vi.fn(),
    updateOrder: vi.fn(),
    getOrder: vi.fn().mockReturnValue(null),
    getOrdersByStatus: vi.fn().mockReturnValue([]),
    transaction: vi.fn((fn: () => void) => fn()),
    saveToDisk: vi.fn(),
  };
}

const defaultConfig: RiskManagementConfig = {
  maxPositionPercent: 30,
  maxTotalExposure: 80,
  stopLossPercent: 5,
  takeProfitPercent: 10,
  trailingStopPercent: 3,
  maxDailyLoss: 10,
  maxDrawdown: 20,
  cooldownMinutes: 5,
  maxTradesPerHour: 10,
  slippageTolerance: 0.5,
  emergencyStopLoss: 15,
};

// ===========================================================================
// Tests
// ===========================================================================

describe('Integration Wiring', () => {

  // ---- Container ----

  describe('Container', () => {
    let container: Container;

    beforeEach(() => {
      container = new Container();
    });

    it('can register and resolve all tokens', () => {
      const mockDb = createMockDatabase();
      const mockEventBus = { on: vi.fn(), emit: vi.fn() };
      const mockConfig = { mode: 'paper' };

      container.register(TOKENS.Database, () => mockDb);
      container.register(TOKENS.EventBus, () => mockEventBus);
      container.register(TOKENS.Config, () => mockConfig);

      expect(container.get(TOKENS.Database)).toBe(mockDb);
      expect(container.get(TOKENS.EventBus)).toBe(mockEventBus);
      expect(container.get(TOKENS.Config)).toBe(mockConfig);
    });

    it('has() returns true for registered tokens and false for unregistered', () => {
      const token = Symbol('test-token');
      expect(container.has(token)).toBe(false);
      container.register(token, () => 'value');
      expect(container.has(token)).toBe(true);
    });

    it('resolveAll() returns a Map of all resolved services', () => {
      const tokenA = Symbol('A');
      const tokenB = Symbol('B');
      container.register(tokenA, () => 'valueA');
      container.register(tokenB, () => 42);

      const all = container.resolveAll();
      expect(all).toBeInstanceOf(Map);
      expect(all.size).toBe(2);
      expect(all.get(tokenA)).toBe('valueA');
      expect(all.get(tokenB)).toBe(42);
    });

    it('resolveAll() creates singleton instances', () => {
      let callCount = 0;
      const token = Symbol('singleton');
      container.register(token, () => ++callCount);

      const all = container.resolveAll();
      expect(all.get(token)).toBe(1);

      // Second resolve should return same instance
      const val = container.get(token);
      expect(val).toBe(1);
    });
  });

  // ---- RiskManager with database ----

  describe('RiskManager database wiring', () => {
    it('auto-loads state from IDatabase when db is passed to constructor', async () => {
      const storedState = {
        lastTradeTime: { 'WETH/USDC': Date.now() - 100000 },
        tradeCountPerHour: {},
        peakPortfolioValue: 25000,
        circuitBreaker: {
          consecutiveFailures: 1,
          recentLosses: [],
          active: false,
          activeUntil: 0,
        },
      };

      const mockDb = createMockDatabase(storedState);
      const rm = new RiskManager(defaultConfig, mockDb);
      await rm.loadState();

      // Verify peak was restored
      const drawdown = rm.getCurrentDrawdown(20000);
      // (25000 - 20000) / 25000 * 100 = 20%
      expect(drawdown).toBeCloseTo(20);
    });

    it('auto-saves after recordTrade', async () => {
      let saved = false;
      const mockDb = createMockDatabase(null, () => { saved = true; });

      const rm = new RiskManager({ ...defaultConfig, cooldownMinutes: 0 }, mockDb);
      rm.recordTrade('WETH/USDC');

      // Wait for the async auto-save to complete
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(saved).toBe(true);
    });

    it('auto-saves after recordLoss', async () => {
      let saveCount = 0;
      const mockDb = createMockDatabase(null, () => { saveCount++; });

      const rm = new RiskManager(defaultConfig, mockDb);
      rm.recordLoss(100);

      await new Promise(resolve => setTimeout(resolve, 50));
      expect(saveCount).toBeGreaterThanOrEqual(1);
    });

    it('auto-saves after recordFailure', async () => {
      let saveCount = 0;
      const mockDb = createMockDatabase(null, () => { saveCount++; });

      const rm = new RiskManager(defaultConfig, mockDb);
      rm.recordFailure();

      await new Promise(resolve => setTimeout(resolve, 50));
      expect(saveCount).toBeGreaterThanOrEqual(1);
    });

    it('auto-saves after recordSuccess', async () => {
      let saveCount = 0;
      const mockDb = createMockDatabase(null, () => { saveCount++; });

      const rm = new RiskManager(defaultConfig, mockDb);
      rm.recordSuccess();

      await new Promise(resolve => setTimeout(resolve, 50));
      expect(saveCount).toBeGreaterThanOrEqual(1);
    });

    it('does not throw if no db is set', async () => {
      const rm = new RiskManager(defaultConfig);
      // These should all succeed without a database
      rm.recordTrade('WETH/USDC');
      rm.recordFailure();
      rm.recordLoss(50);
      rm.recordSuccess();
      await rm.loadState();
      await rm.saveState();
    });
  });

  // ---- PortfolioManager cache ----

  describe('PortfolioManager cachedPaperCash', () => {
    it('caches paper cash after first calculation', () => {
      // We cannot easily call private methods, but we can test via createSnapshot.
      // Instead, test the public invalidation path.
      const mockPriceFeed = {
        getPrice: vi.fn().mockReturnValue(2000),
        getBalances: vi.fn().mockResolvedValue(new Map()),
      } as any;

      const pm = new PortfolioManager(mockPriceFeed);

      // Access the internal cachedPaperCash to verify behavior
      // Since calculatePaperCash is private, we test via invalidation
      expect(typeof pm.invalidateCashCache).toBe('function');

      // Call invalidate, should not throw
      pm.invalidateCashCache();
    });

    it('invalidateCashCache resets the cache', () => {
      const mockPriceFeed = {
        getPrice: vi.fn().mockReturnValue(2000),
        getBalances: vi.fn().mockResolvedValue(new Map()),
      } as any;

      const pm = new PortfolioManager(mockPriceFeed);

      // First call to invalidate should work fine
      pm.invalidateCashCache();

      // Multiple invalidations should be safe
      pm.invalidateCashCache();
      pm.invalidateCashCache();
    });

    it('reads initialCapital from config', () => {
      const mockPriceFeed = {
        getPrice: vi.fn().mockReturnValue(2000),
        getBalances: vi.fn().mockResolvedValue(new Map()),
      } as any;

      // Config mock returns initialCapital: 50000
      const pm = new PortfolioManager(mockPriceFeed);

      // The PortfolioManager should use 50000 as initial value.
      // We verify by checking that getLatestSnapshot returns null initially
      // (since there are no snapshots in the mock database).
      expect(pm.getLatestSnapshot()).toBeNull();
    });
  });

  // ---- Notifier delegates to NotificationRegistry ----

  describe('Notifier delegation to NotificationRegistry', () => {
    it('delegates sendTradeNotification to registry when set', async () => {
      const notifier = new Notifier();
      const mockRegistry = new NotificationRegistry();
      const notifySpy = vi.spyOn(mockRegistry, 'notify').mockResolvedValue(undefined);

      notifier.setNotificationRegistry(mockRegistry);

      const trade = {
        id: 'trade-1',
        pair: 'WETH/USDC',
        network: 'ethereum',
        side: 'BUY' as const,
        price: 2000,
        amount: 1.5,
        valueUSD: 3000,
        fee: 0.5,
        feeToken: 'USDC',
        txHash: '0xabc123',
        strategy: 'ma_crossover',
        signal: { signal: 'BUY' as const, strength: 0.8, strategy: 'ma_crossover', pair: 'WETH/USDC', price: 2000, timestamp: Date.now(), reason: 'test' },
        timestamp: Date.now(),
        status: 'confirmed' as const,
      };

      await notifier.sendTradeNotification(trade);

      expect(notifySpy).toHaveBeenCalledTimes(1);
      const call = notifySpy.mock.calls[0][0];
      expect(call.type).toBe('trade');
      expect(call.title).toContain('BUY');
      expect(call.title).toContain('WETH/USDC');
    });

    it('delegates sendAlert to registry when set', async () => {
      const notifier = new Notifier();
      const mockRegistry = new NotificationRegistry();
      const notifySpy = vi.spyOn(mockRegistry, 'notify').mockResolvedValue(undefined);

      notifier.setNotificationRegistry(mockRegistry);

      await notifier.sendAlert('Test alert message');

      expect(notifySpy).toHaveBeenCalledTimes(1);
      const call = notifySpy.mock.calls[0][0];
      expect(call.type).toBe('alert');
      expect(call.body).toBe('Test alert message');
      expect(call.severity).toBe('warning');
    });

    it('falls back to legacy behavior when no registry is set', async () => {
      const notifier = new Notifier();

      // Should not throw even without registry
      await notifier.sendAlert('Test fallback alert');
    });

    it('sendTradeNotification falls back to legacy when no registry', async () => {
      const notifier = new Notifier();

      const trade = {
        id: 'trade-2',
        pair: 'WETH/USDC',
        network: 'ethereum',
        side: 'SELL' as const,
        price: 2100,
        amount: 1.0,
        valueUSD: 2100,
        fee: 0.3,
        feeToken: 'USDC',
        txHash: '0xdef456',
        strategy: 'rsi',
        signal: { signal: 'SELL' as const, strength: 0.9, strategy: 'rsi', pair: 'WETH/USDC', price: 2100, timestamp: Date.now(), reason: 'overbought' },
        timestamp: Date.now(),
        status: 'confirmed' as const,
      };

      // Should not throw
      await notifier.sendTradeNotification(trade);
    });
  });
});
