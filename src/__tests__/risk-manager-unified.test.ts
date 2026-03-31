import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RiskManager } from '../engine/risk-manager';
import type { TradeSignal, Position, Candle } from '../utils/types';
import type { RiskManagementConfig } from '../config/schema';
import type { IDatabase } from '../data/db/interface';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('../data/database', () => ({
  getOpenPositions: vi.fn(() => []),
  getTradesToday: vi.fn(() => []),
}));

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

function makeSignal(overrides: Partial<TradeSignal> = {}): TradeSignal {
  return {
    signal: 'BUY',
    strength: 0.8,
    strategy: 'test',
    pair: 'WETH/USDC',
    price: 2000,
    timestamp: Date.now(),
    reason: 'test signal',
    ...overrides,
  };
}

function makePosition(overrides: Partial<Position> = {}): Position {
  return {
    id: 'pos1',
    pair: 'WETH/USDC',
    network: 'ethereum',
    side: 'LONG',
    entryPrice: 2000,
    currentPrice: 2100,
    amount: 1,
    valueUSD: 2100,
    unrealizedPnl: 100,
    unrealizedPnlPercent: 5,
    stopLoss: 1900,
    takeProfit: 2200,
    trailingStop: 2050,
    highestPrice: 2100,
    openedAt: Date.now() - 3600000,
    strategy: 'test',
    ...overrides,
  };
}

function makeCandles(count: number, basePrice: number = 2000): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const variation = (Math.random() - 0.5) * 100;
    const open = basePrice + variation;
    const high = open + Math.random() * 50;
    const low = open - Math.random() * 50;
    const close = open + (Math.random() - 0.5) * 40;
    candles.push({
      timestamp: Date.now() - (count - i) * 60000,
      open,
      high,
      low,
      close,
      volume: 100 + Math.random() * 200,
    });
  }
  return candles;
}

describe('RiskManager (Unified)', () => {
  let rm: RiskManager;

  beforeEach(() => {
    rm = new RiskManager({ ...defaultConfig });
  });

  // ---- Basic functionality (backward compatible) ----

  describe('canTrade', () => {
    it('allows trade when all checks pass', () => {
      const result = rm.canTrade(makeSignal(), 10000, 5000);
      expect(result.allowed).toBe(true);
      expect(result.reason).toBe('OK');
    });

    it('blocks trade during cooldown', () => {
      rm.recordTrade('WETH/USDC');
      const result = rm.canTrade(makeSignal(), 10000, 5000);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Cooldown');
    });

    it('blocks trade when max trades per hour reached', () => {
      const config = { ...defaultConfig, maxTradesPerHour: 2, cooldownMinutes: 0 };
      rm = new RiskManager(config);
      rm.recordTrade('WETH/USDC');
      rm.recordTrade('WETH/USDC');
      const result = rm.canTrade(makeSignal(), 10000, 5000);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Hourly trade limit');
    });

    it('blocks trade when max drawdown exceeded', () => {
      rm.updatePeakValue(10000);
      const result = rm.canTrade(makeSignal(), 7500, 5000);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Max drawdown');
    });

    it('blocks trade when cash balance is 0', () => {
      const result = rm.canTrade(makeSignal({ signal: 'BUY' }), 10000, 0);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('cash balance');
    });
  });

  describe('calculatePositionSize', () => {
    it('returns a Half-Kelly sized position', () => {
      const signal = makeSignal({ strength: 0.8 });
      const size = rm.calculatePositionSize(signal, 10000, 5000);
      // maxPositionValue = 10000 * 0.30 = 3000
      // kellyFraction = 0.8 * 0.5 = 0.4
      // positionValue = 3000 * 0.4 = 1200
      expect(size).toBeCloseTo(1200, 0);
    });

    it('caps at 95% of cash balance', () => {
      const signal = makeSignal({ strength: 1.0 });
      // maxPositionValue = 100000 * 0.30 = 30000
      // kellyFraction = 1.0 * 0.5 = 0.5
      // positionValue = 30000 * 0.5 = 15000
      // cashBalance * 0.95 = 475 (limits it)
      const size = rm.calculatePositionSize(signal, 100000, 500);
      expect(size).toBeCloseTo(475, 0);
    });

    it('enforces minimum of 10', () => {
      const signal = makeSignal({ strength: 0.01 });
      const size = rm.calculatePositionSize(signal, 100, 50);
      expect(size).toBeGreaterThanOrEqual(10);
    });
  });

  describe('checkPositionRisk', () => {
    it('triggers stop loss for LONG', () => {
      const pos = makePosition({ side: 'LONG', stopLoss: 1900 });
      const result = rm.checkPositionRisk(pos, 1850);
      expect(result.action).toBe('CLOSE');
      expect(result.reason).toContain('Stop loss');
    });

    it('triggers take profit for LONG', () => {
      const pos = makePosition({ side: 'LONG', takeProfit: 2200 });
      const result = rm.checkPositionRisk(pos, 2250);
      expect(result.action).toBe('CLOSE');
      expect(result.reason).toContain('Take profit');
    });

    it('triggers trailing stop for LONG', () => {
      const pos = makePosition({ side: 'LONG', trailingStop: 2050 });
      const result = rm.checkPositionRisk(pos, 2040);
      expect(result.action).toBe('CLOSE');
      expect(result.reason).toContain('Trailing stop');
    });

    it('updates trailing stop on new high for LONG', () => {
      const pos = makePosition({ side: 'LONG', highestPrice: 2100, trailingStop: 2037, takeProfit: 2500 });
      const result = rm.checkPositionRisk(pos, 2200);
      expect(result.action).toBe('UPDATE');
      expect(result.newTrailingStop).toBeDefined();
      expect(result.newTrailingStop!).toBeGreaterThan(2037);
    });

    it('holds position when no trigger', () => {
      const pos = makePosition({
        side: 'LONG',
        entryPrice: 2000,
        stopLoss: 1900,
        takeProfit: 2200,
        trailingStop: 2000,
        highestPrice: 2100,
      });
      const result = rm.checkPositionRisk(pos, 2050);
      expect(result.action).toBe('HOLD');
    });

    it('triggers emergency stop loss', () => {
      const pos = makePosition({ side: 'LONG', entryPrice: 2000, stopLoss: 0 });
      // 15% loss: price drops to 1700 => pnl = -15%
      const result = rm.checkPositionRisk(pos, 1700);
      expect(result.action).toBe('CLOSE');
      expect(result.reason).toContain('Emergency stop loss');
    });
  });

  // ---- ATR-based position sizing ----

  describe('calculatePositionSizeATR', () => {
    it('calculates ATR-based position size with valid candles', () => {
      const candles = makeCandles(20, 2000);
      const signal = makeSignal({ strength: 0.8, price: 2000 });
      const size = rm.calculatePositionSizeATR(signal, candles, 10000, 5000);
      expect(size).toBeGreaterThan(0);
      expect(size).toBeLessThanOrEqual(5000 * 0.95);
    });

    it('falls back to Kelly sizing with insufficient candles', () => {
      const candles = makeCandles(2, 2000);
      const signal = makeSignal({ strength: 0.8, price: 2000 });
      const atrSize = rm.calculatePositionSizeATR(signal, candles, 10000, 5000);
      const kellySize = rm.calculatePositionSize(signal, 10000, 5000);
      // With insufficient data for ATR, should fall back to Kelly
      expect(atrSize).toBeCloseTo(kellySize, 0);
    });

    it('respects max position and cash limits', () => {
      const candles = makeCandles(20, 2000);
      const signal = makeSignal({ strength: 1.0, price: 2000 });
      const size = rm.calculatePositionSizeATR(signal, candles, 10000, 200);
      expect(size).toBeLessThanOrEqual(200 * 0.95);
    });
  });

  // ---- Correlation limits ----

  describe('checkCorrelatedExposure', () => {
    it('allows exposure within limits', () => {
      const positions = [makePosition({ pair: 'WETH/USDC', valueUSD: 1000 })];
      const result = rm.checkCorrelatedExposure('WETH/USDT', positions, 10000);
      expect(result.allowed).toBe(true);
    });

    it('blocks when correlated exposure exceeds group limit', () => {
      // maxPositionPercent=30, so max correlated = 30 * 1.5 = 45%
      const positions = [
        makePosition({ pair: 'WETH/USDC', valueUSD: 3000 }),
        makePosition({ pair: 'WETH/USDT', valueUSD: 2000 }),
      ];
      // Total correlated = 5000 / 10000 = 50% > 45%
      const result = rm.checkCorrelatedExposure('WETH/DAI', positions, 10000);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Correlated exposure');
    });

    it('treats uncorrelated pairs independently', () => {
      const positions = [
        makePosition({ pair: 'WETH/USDC', valueUSD: 4000 }),
        makePosition({ pair: 'WBTC/USDC', valueUSD: 4000 }),
      ];
      // WETH group: 4000/10000=40%, under 45%
      const result = rm.checkCorrelatedExposure('WETH/USDT', positions, 10000);
      expect(result.allowed).toBe(true);
      expect(result.currentExposure).toBeCloseTo(40);
    });
  });

  // ---- Circuit breaker ----

  describe('circuit breaker', () => {
    it('activates after 5 consecutive failures', () => {
      for (let i = 0; i < 5; i++) {
        rm.recordFailure();
      }
      const cb = rm.checkCircuitBreaker();
      expect(cb.active).toBe(true);
      expect(cb.resumeAt).toBeDefined();
    });

    it('blocks trading when circuit breaker is active', () => {
      for (let i = 0; i < 5; i++) {
        rm.recordFailure();
      }
      const result = rm.canTrade(makeSignal(), 10000, 5000);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Circuit breaker');
    });

    it('activates after 3 rapid losses in 10 minutes', () => {
      rm.recordLoss(100);
      rm.recordLoss(200);
      rm.recordLoss(300);
      const cb = rm.checkCircuitBreaker();
      expect(cb.active).toBe(true);
    });

    it('recordSuccess resets consecutive failures', () => {
      rm.recordFailure();
      rm.recordFailure();
      rm.recordSuccess();
      // After reset, 5 more failures needed
      rm.recordFailure();
      rm.recordFailure();
      const cb = rm.checkCircuitBreaker();
      expect(cb.active).toBe(false);
    });

    it('does not activate for spread-out losses', () => {
      // Manually test: only 2 losses should not trigger
      rm.recordLoss(100);
      rm.recordLoss(200);
      const cb = rm.checkCircuitBreaker();
      expect(cb.active).toBe(false);
    });

    it('getCircuitBreakerState returns current state', () => {
      rm.recordFailure();
      rm.recordFailure();
      const state = rm.getCircuitBreakerState();
      expect(state.consecutiveFailures).toBe(2);
      expect(state.active).toBe(false);
    });

    it('resets circuit breaker after duration expires', async () => {
      // Activate circuit breaker
      for (let i = 0; i < 5; i++) {
        rm.recordFailure();
      }
      expect(rm.checkCircuitBreaker().active).toBe(true);

      // Manually override the circuitBreakerUntil to the past
      const state = rm.getCircuitBreakerState();
      expect(state.active).toBe(true);

      // We can test this by creating a new RM and loading state with expired time
      const rm2 = new RiskManager({ ...defaultConfig });
      const mockDb = createMockDatabase({
        lastTradeTime: {},
        tradeCountPerHour: {},
        peakPortfolioValue: 0,
        circuitBreaker: {
          consecutiveFailures: 5,
          recentLosses: [],
          active: true,
          activeUntil: Date.now() - 1000, // expired
        },
      });
      rm2.setDatabase(mockDb);
      await rm2.loadState();

      const cb = rm2.checkCircuitBreaker();
      expect(cb.active).toBe(false);
    });
  });

  // ---- State persistence ----

  describe('state persistence', () => {
    it('saves and loads risk state via IDatabase', async () => {
      let savedState: any = null;
      const mockDb = createMockDatabase(null, (state: any) => {
        savedState = state;
      });

      rm.setDatabase(mockDb);
      rm.updatePeakValue(15000);
      rm.recordTrade('WETH/USDC');
      rm.recordFailure();
      rm.recordFailure();

      await rm.saveState();

      expect(savedState).not.toBeNull();
      expect(savedState.peakPortfolioValue).toBe(15000);
      expect(savedState.lastTradeTime['WETH/USDC']).toBeDefined();
      expect(savedState.circuitBreaker.consecutiveFailures).toBe(2);
      expect(savedState.circuitBreaker.active).toBe(false);
    });

    it('loads state from database on startup', async () => {
      const storedState = {
        lastTradeTime: { 'WETH/USDC': Date.now() - 600000 },
        tradeCountPerHour: {},
        peakPortfolioValue: 20000,
        circuitBreaker: {
          consecutiveFailures: 3,
          recentLosses: [],
          active: false,
          activeUntil: 0,
        },
      };

      const mockDb = createMockDatabase(storedState);
      rm.setDatabase(mockDb);
      await rm.loadState();

      // Verify peak was restored
      const drawdown = rm.getCurrentDrawdown(18000);
      // (20000 - 18000) / 20000 * 100 = 10%
      expect(drawdown).toBeCloseTo(10);

      // Verify circuit breaker state was restored
      const cbState = rm.getCircuitBreakerState();
      expect(cbState.consecutiveFailures).toBe(3);
    });

    it('handles missing database gracefully', async () => {
      // No db set, should not throw
      await rm.loadState();
      await rm.saveState();
    });

    it('handles database errors gracefully', async () => {
      const mockDb: IDatabase = {
        ...createMockDatabase(null),
        loadRiskState: () => { throw new Error('DB error'); },
        saveRiskState: () => { throw new Error('DB error'); },
      };

      rm.setDatabase(mockDb);
      // Should not throw
      await rm.loadState();
      await rm.saveState();
    });
  });

  // ---- Drawdown ----

  describe('drawdown tracking', () => {
    it('tracks peak portfolio value', () => {
      rm.updatePeakValue(10000);
      rm.updatePeakValue(12000);
      rm.updatePeakValue(11000); // should not lower peak
      expect(rm.getCurrentDrawdown(11000)).toBeCloseTo((12000 - 11000) / 12000 * 100);
    });

    it('returns 0 drawdown when no peak set', () => {
      expect(rm.getCurrentDrawdown(10000)).toBe(0);
    });
  });

  describe('stop loss and take profit calculations', () => {
    it('calculates stop loss for LONG', () => {
      const sl = rm.calculateStopLoss(2000, 'LONG');
      // 2000 * (1 - 5/100) = 1900
      expect(sl).toBeCloseTo(1900);
    });

    it('calculates stop loss for SHORT', () => {
      const sl = rm.calculateStopLoss(2000, 'SHORT');
      // 2000 * (1 + 5/100) = 2100
      expect(sl).toBeCloseTo(2100);
    });

    it('calculates take profit for LONG', () => {
      const tp = rm.calculateTakeProfit(2000, 'LONG');
      // 2000 * (1 + 10/100) = 2200
      expect(tp).toBeCloseTo(2200);
    });

    it('calculates take profit for SHORT', () => {
      const tp = rm.calculateTakeProfit(2000, 'SHORT');
      // 2000 * (1 - 10/100) = 1800
      expect(tp).toBeCloseTo(1800);
    });
  });
});

// ---- Helper: mock IDatabase ----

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
