import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OrderReconciler } from '../engine/order-reconciler';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';
import type { IUnifiedExchangeAdapter, ExchangeOrder } from '../exchanges/interfaces';
import type { IDatabase } from '../data/db/interface';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

function makeOrder(overrides: Partial<ExchangeOrder> = {}): ExchangeOrder {
  return {
    id: 'order-1',
    exchange: 'binance',
    pair: 'BTC/USDT',
    side: 'BUY',
    type: 'LIMIT',
    status: 'submitted',
    price: 65000,
    amount: 1,
    filledAmount: 0,
    filledPrice: 0,
    fee: 0,
    feeAsset: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

function createMockAdapter(overrides: Partial<IUnifiedExchangeAdapter> = {}): IUnifiedExchangeAdapter {
  return {
    name: 'mock-exchange',
    type: 'cex',
    supportedOrderTypes: () => ['MARKET', 'LIMIT'],
    supportsShort: () => true,
    getPrice: vi.fn(),
    placeOrder: vi.fn(),
    getOrderStatus: vi.fn(),
    cancelOrder: vi.fn(),
    getBalances: vi.fn(),
    ...overrides,
  } as IUnifiedExchangeAdapter;
}

function createMockDb(overrides: Partial<IDatabase> = {}): IDatabase {
  return {
    initialize: vi.fn(),
    close: vi.fn(),
    insertCandle: vi.fn(),
    insertCandles: vi.fn(),
    getCandles: vi.fn().mockReturnValue([]),
    getLatestCandle: vi.fn(),
    cleanOldCandles: vi.fn(),
    insertTrade: vi.fn(),
    updateTradeStatus: vi.fn(),
    getRecentTrades: vi.fn().mockReturnValue([]),
    getTradesToday: vi.fn().mockReturnValue([]),
    upsertPosition: vi.fn(),
    closePosition: vi.fn(),
    getOpenPositions: vi.fn().mockReturnValue([]),
    getPositionByPair: vi.fn(),
    insertSnapshot: vi.fn(),
    getLatestSnapshot: vi.fn(),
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
    loadRiskState: vi.fn(),
    insertOrder: vi.fn(),
    updateOrder: vi.fn(),
    getOrder: vi.fn(),
    getOrdersByStatus: vi.fn().mockReturnValue([]),
    transaction: vi.fn(),
    saveToDisk: vi.fn(),
    ...overrides,
  } as IDatabase;
}

describe('OrderReconciler', () => {
  let adapter: IUnifiedExchangeAdapter;
  let db: IDatabase;
  let bus: EventBus;
  let reconciler: OrderReconciler;

  beforeEach(() => {
    adapter = createMockAdapter();
    db = createMockDb();
    bus = new EventBus();
    reconciler = new OrderReconciler(adapter, db, bus);
  });

  // -------------------------------------------------------------------------
  // No open orders
  // -------------------------------------------------------------------------

  it('returns 0 when there are no open orders', async () => {
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([]);

    const count = await reconciler.reconcile();

    expect(count).toBe(0);
    expect(adapter.getOrderStatus).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Stale order: submitted on local, filled on exchange
  // -------------------------------------------------------------------------

  it('updates a submitted order that is filled on the exchange', async () => {
    const localOrder = makeOrder({ id: 'o1', status: 'submitted', externalId: 'ext-1' });
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    const exchangeOrder = makeOrder({
      id: 'ext-1',
      status: 'filled',
      filledAmount: 1,
      filledPrice: 65100,
      fee: 6.51,
      feeAsset: 'USDT',
    });
    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(exchangeOrder);

    const filledHandler = vi.fn();
    bus.on(Events.ORDER_FILLED, filledHandler);

    const count = await reconciler.reconcile();

    expect(count).toBe(1);
    expect(adapter.getOrderStatus).toHaveBeenCalledWith('ext-1');
    expect(db.updateOrder).toHaveBeenCalledWith('o1', expect.objectContaining({
      status: 'filled',
      filledAmount: 1,
      filledPrice: 65100,
      fee: 6.51,
      feeAsset: 'USDT',
    }));
    expect(filledHandler).toHaveBeenCalledOnce();
  });

  // -------------------------------------------------------------------------
  // Stale order: submitted on local, cancelled on exchange
  // -------------------------------------------------------------------------

  it('updates a submitted order that is cancelled on the exchange', async () => {
    const localOrder = makeOrder({ id: 'o2', status: 'submitted', externalId: 'ext-2' });
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeOrder({ status: 'cancelled' })
    );

    const cancelHandler = vi.fn();
    bus.on(Events.ORDER_CANCELLED, cancelHandler);

    const count = await reconciler.reconcile();

    expect(count).toBe(1);
    expect(db.updateOrder).toHaveBeenCalledWith('o2', expect.objectContaining({
      status: 'cancelled',
    }));
    expect(cancelHandler).toHaveBeenCalledOnce();
  });

  // -------------------------------------------------------------------------
  // Stale order: partial on local, filled on exchange
  // -------------------------------------------------------------------------

  it('updates a partial order that is now filled', async () => {
    const localOrder = makeOrder({
      id: 'o3',
      status: 'partial',
      filledAmount: 0.5,
      externalId: 'ext-3',
    });
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeOrder({ status: 'filled', filledAmount: 1, filledPrice: 65000 })
    );

    const count = await reconciler.reconcile();

    expect(count).toBe(1);
    expect(db.updateOrder).toHaveBeenCalledWith('o3', expect.objectContaining({
      status: 'filled',
      filledAmount: 1,
    }));
  });

  // -------------------------------------------------------------------------
  // Status matches but fill amounts differ
  // -------------------------------------------------------------------------

  it('updates fill amounts when status matches but filledAmount differs', async () => {
    const localOrder = makeOrder({
      id: 'o4',
      status: 'submitted',
      filledAmount: 0,
      externalId: 'ext-4',
    });
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    // Exchange says still submitted but partially filled (edge case: exchange reports partial fill
    // but hasn't transitioned to PARTIALLY_FILLED status yet)
    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeOrder({ status: 'submitted', filledAmount: 0.3, filledPrice: 65000 })
    );

    const count = await reconciler.reconcile();

    expect(count).toBe(1);
    expect(db.updateOrder).toHaveBeenCalledWith('o4', expect.objectContaining({
      filledAmount: 0.3,
      filledPrice: 65000,
    }));
  });

  // -------------------------------------------------------------------------
  // Status and fill amounts both match — no update needed
  // -------------------------------------------------------------------------

  it('does not update when local and exchange state are identical', async () => {
    const localOrder = makeOrder({
      id: 'o5',
      status: 'submitted',
      filledAmount: 0,
      externalId: 'ext-5',
    });
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeOrder({ status: 'submitted', filledAmount: 0 })
    );

    const count = await reconciler.reconcile();

    expect(count).toBe(0);
    expect(db.updateOrder).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Multiple orders: mixed results
  // -------------------------------------------------------------------------

  it('reconciles multiple orders with mixed results', async () => {
    const orders = [
      makeOrder({ id: 'o1', status: 'submitted', externalId: 'ext-1' }),
      makeOrder({ id: 'o2', status: 'partial', filledAmount: 0.5, externalId: 'ext-2' }),
      makeOrder({ id: 'o3', status: 'submitted', externalId: 'ext-3' }),
    ];
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue(orders);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(makeOrder({ status: 'filled', filledAmount: 1 }))   // o1: submitted->filled
      .mockResolvedValueOnce(makeOrder({ status: 'partial', filledAmount: 0.5 })) // o2: no change
      .mockResolvedValueOnce(makeOrder({ status: 'expired' }));                   // o3: submitted->expired

    const count = await reconciler.reconcile();

    expect(count).toBe(2);
    expect(adapter.getOrderStatus).toHaveBeenCalledTimes(3);
  });

  // -------------------------------------------------------------------------
  // Exchange query failure for one order doesn't block others
  // -------------------------------------------------------------------------

  it('continues reconciling when one order query fails', async () => {
    const orders = [
      makeOrder({ id: 'o1', status: 'submitted', externalId: 'ext-1' }),
      makeOrder({ id: 'o2', status: 'submitted', externalId: 'ext-2' }),
    ];
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue(orders);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(makeOrder({ status: 'filled', filledAmount: 1 }));

    const count = await reconciler.reconcile();

    expect(count).toBe(1);
    expect(adapter.getOrderStatus).toHaveBeenCalledTimes(2);
  });

  // -------------------------------------------------------------------------
  // Uses order.id as fallback when externalId is not set
  // -------------------------------------------------------------------------

  it('uses order.id when externalId is not set', async () => {
    const localOrder = makeOrder({ id: 'o1', status: 'submitted' });
    delete (localOrder as any).externalId;
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeOrder({ status: 'filled', filledAmount: 1 })
    );

    await reconciler.reconcile();

    expect(adapter.getOrderStatus).toHaveBeenCalledWith('o1');
  });

  // -------------------------------------------------------------------------
  // Expired order reconciliation
  // -------------------------------------------------------------------------

  it('updates submitted order to expired', async () => {
    const localOrder = makeOrder({ id: 'o1', status: 'submitted', externalId: 'ext-1' });
    (db.getOrdersByStatus as ReturnType<typeof vi.fn>).mockReturnValue([localOrder]);

    (adapter.getOrderStatus as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeOrder({ status: 'expired' })
    );

    const expiredHandler = vi.fn();
    bus.on(Events.ORDER_EXPIRED, expiredHandler);

    const count = await reconciler.reconcile();

    expect(count).toBe(1);
    expect(db.updateOrder).toHaveBeenCalledWith('o1', expect.objectContaining({
      status: 'expired',
    }));
    expect(expiredHandler).toHaveBeenCalledOnce();
  });
});
