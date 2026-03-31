import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  setDatabaseInstance,
  getDatabaseInstance,
  insertCandle,
  getCandles,
  insertCandles,
  getLatestCandle,
  insertTrade,
  updateTradeStatus,
  getRecentTrades,
  getTradesToday,
  upsertPosition,
  closePosition,
  getOpenPositions,
  getPositionByPair,
  insertSnapshot,
  getLatestSnapshot,
  getSnapshots,
  insertSignal,
  getRecentSignals,
  upsertDailyStats,
  getDailyStats,
  cleanOldCandles,
} from '../data/database';
import type { IDatabase } from '../data/db/interface';
import type { Candle, Trade, Position, PortfolioSnapshot } from '../utils/types';

function createMockDatabase(): IDatabase {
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
    saveRiskState: vi.fn(),
    loadRiskState: vi.fn().mockReturnValue(null),
    insertOrder: vi.fn(),
    updateOrder: vi.fn(),
    getOrder: vi.fn().mockReturnValue(null),
    getOrdersByStatus: vi.fn().mockReturnValue([]),
    transaction: vi.fn(),
    saveToDisk: vi.fn(),
  };
}

describe('database compatibility shim', () => {
  let mockDb: IDatabase;

  beforeEach(() => {
    mockDb = createMockDatabase();
    setDatabaseInstance(mockDb);
  });

  afterEach(() => {
    // Reset to remove the mock so other tests are not affected
    setDatabaseInstance(null as unknown as IDatabase);
  });

  it('setDatabaseInstance / getDatabaseInstance round-trips', () => {
    expect(getDatabaseInstance()).toBe(mockDb);
  });

  // ---- Candle delegation ----

  it('delegates insertCandle to IDatabase', () => {
    const candle: Candle = { timestamp: 1000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 };
    insertCandle('BTC/USDT', '1h', candle);
    expect(mockDb.insertCandle).toHaveBeenCalledWith('BTC/USDT', '1h', candle);
  });

  it('delegates insertCandles to IDatabase', () => {
    const candles: Candle[] = [
      { timestamp: 1000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 },
      { timestamp: 2000, open: 1.5, high: 2.5, low: 1, close: 2, volume: 200 },
    ];
    insertCandles('BTC/USDT', '1h', candles);
    expect(mockDb.insertCandles).toHaveBeenCalledWith('BTC/USDT', '1h', candles);
  });

  it('delegates getCandles to IDatabase', () => {
    const fakeCandles: Candle[] = [{ timestamp: 1000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }];
    (mockDb.getCandles as ReturnType<typeof vi.fn>).mockReturnValue(fakeCandles);

    const result = getCandles('BTC/USDT', '1h', 10);
    expect(mockDb.getCandles).toHaveBeenCalledWith('BTC/USDT', '1h', 10, undefined);
    expect(result).toEqual(fakeCandles);
  });

  it('delegates getLatestCandle to IDatabase', () => {
    const fakeCandle: Candle = { timestamp: 5000, open: 10, high: 12, low: 9, close: 11, volume: 50 };
    (mockDb.getLatestCandle as ReturnType<typeof vi.fn>).mockReturnValue(fakeCandle);

    const result = getLatestCandle('ETH/USDT', '5m');
    expect(mockDb.getLatestCandle).toHaveBeenCalledWith('ETH/USDT', '5m');
    expect(result).toEqual(fakeCandle);
  });

  it('delegates cleanOldCandles to IDatabase', () => {
    cleanOldCandles('BTC/USDT', '1h', 500);
    expect(mockDb.cleanOldCandles).toHaveBeenCalledWith('BTC/USDT', '1h', 500);
  });

  // ---- Trade delegation ----

  it('delegates insertTrade to IDatabase', () => {
    const trade = { id: 't1' } as Trade;
    insertTrade(trade);
    expect(mockDb.insertTrade).toHaveBeenCalledWith(trade);
  });

  it('delegates updateTradeStatus to IDatabase', () => {
    updateTradeStatus('t1', 'confirmed', '0xabc');
    expect(mockDb.updateTradeStatus).toHaveBeenCalledWith('t1', 'confirmed', '0xabc');
  });

  it('delegates getRecentTrades to IDatabase', () => {
    getRecentTrades(50, 'BTC/USDT');
    expect(mockDb.getRecentTrades).toHaveBeenCalledWith(50, 'BTC/USDT');
  });

  it('delegates getTradesToday to IDatabase', () => {
    getTradesToday();
    expect(mockDb.getTradesToday).toHaveBeenCalled();
  });

  // ---- Position delegation ----

  it('delegates upsertPosition to IDatabase', () => {
    const pos = { id: 'p1' } as Position;
    upsertPosition(pos);
    expect(mockDb.upsertPosition).toHaveBeenCalledWith(pos);
  });

  it('delegates closePosition to IDatabase', () => {
    closePosition('p1');
    expect(mockDb.closePosition).toHaveBeenCalledWith('p1');
  });

  it('delegates getOpenPositions to IDatabase', () => {
    getOpenPositions();
    expect(mockDb.getOpenPositions).toHaveBeenCalled();
  });

  it('delegates getPositionByPair to IDatabase', () => {
    getPositionByPair('ETH/USDT');
    expect(mockDb.getPositionByPair).toHaveBeenCalledWith('ETH/USDT');
  });

  // ---- Snapshot delegation ----

  it('delegates insertSnapshot to IDatabase', () => {
    const snap = { timestamp: 1000 } as PortfolioSnapshot;
    insertSnapshot(snap);
    expect(mockDb.insertSnapshot).toHaveBeenCalledWith(snap);
  });

  it('delegates getLatestSnapshot to IDatabase', () => {
    getLatestSnapshot();
    expect(mockDb.getLatestSnapshot).toHaveBeenCalled();
  });

  it('delegates getSnapshots to IDatabase', () => {
    getSnapshots(100);
    expect(mockDb.getSnapshots).toHaveBeenCalledWith(100);
  });

  // ---- Signal delegation ----

  it('delegates insertSignal to IDatabase', () => {
    const signal = { pair: 'BTC/USDT', strategy: 'test', signal: 'BUY', strength: 0.8, price: 100, reason: 'test', timestamp: 1000 };
    insertSignal(signal);
    expect(mockDb.insertSignal).toHaveBeenCalledWith(signal);
  });

  it('delegates getRecentSignals to IDatabase', () => {
    getRecentSignals(50, 'BTC/USDT');
    expect(mockDb.getRecentSignals).toHaveBeenCalledWith(50, 'BTC/USDT');
  });

  // ---- Daily stats delegation ----

  it('delegates upsertDailyStats to IDatabase', () => {
    const stats = {
      date: '2026-03-31', totalValueUSD: 10000, pnl: 100, pnlPercent: 1,
      tradesCount: 5, winningTrades: 3, losingTrades: 2,
      volumeUSD: 5000, maxDrawdown: 0.02, feesUSD: 10,
    };
    upsertDailyStats(stats);
    expect(mockDb.upsertDailyStats).toHaveBeenCalledWith(stats);
  });

  it('delegates getDailyStats to IDatabase', () => {
    getDailyStats(7);
    expect(mockDb.getDailyStats).toHaveBeenCalledWith(7);
  });
});
