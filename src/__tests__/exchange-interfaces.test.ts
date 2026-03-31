import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BinanceAdapter } from '../exchanges/binance-adapter';
import type { ExchangeOrder, PlaceOrderRequest } from '../exchanges/interfaces';

// Mock logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// Shared mock instance that axios.create() will return
const mockAxiosInstance = {
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
};

// Mock axios
vi.mock('axios', () => ({
  default: {
    create: vi.fn(() => mockAxiosInstance),
  },
}));

describe('BinanceAdapter - IUnifiedExchangeAdapter', () => {
  let adapter: BinanceAdapter;
  const mockAxios = mockAxiosInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    adapter = new BinanceAdapter({
      apiKey: 'test-api-key',
      apiSecret: 'test-api-secret',
      testnet: true,
    });
  });

  // ---------------------------------------------------------------------------
  // Metadata / capabilities
  // ---------------------------------------------------------------------------

  it('has correct name and type', () => {
    expect(adapter.name).toBe('binance');
    expect(adapter.type).toBe('cex');
  });

  it('supportedOrderTypes returns MARKET and LIMIT', () => {
    expect(adapter.supportedOrderTypes()).toEqual(['MARKET', 'LIMIT']);
  });

  it('supportsShort returns true', () => {
    expect(adapter.supportsShort()).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // getPrice (unified, single-arg)
  // ---------------------------------------------------------------------------

  it('getPrice with pair string fetches price', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: { symbol: 'BTCUSDT', price: '65000.50' },
    });

    const price = await adapter.getPrice('BTCUSDT');
    expect(price).toBe(65000.50);
    expect(mockAxios.get).toHaveBeenCalledWith('/api/v3/ticker/price', {
      params: { symbol: 'BTCUSDT' },
    });
  });

  it('getPrice with slash-pair normalizes to symbol', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: { symbol: 'ETHUSDC', price: '3500.25' },
    });

    const price = await adapter.getPrice('ETH/USDC');
    expect(price).toBe(3500.25);
    expect(mockAxios.get).toHaveBeenCalledWith('/api/v3/ticker/price', {
      params: { symbol: 'ETHUSDC' },
    });
  });

  // ---------------------------------------------------------------------------
  // getPrice (legacy, 4-arg - backward compatibility)
  // ---------------------------------------------------------------------------

  it('getPrice with 4 args (legacy) still works', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: { symbol: 'BTCUSDT', price: '64000.00' },
    });

    const price = await adapter.getPrice('BTC', 'USDT', 8, 6);
    expect(price).toBe(64000.00);
    expect(mockAxios.get).toHaveBeenCalledWith('/api/v3/ticker/price', {
      params: { symbol: 'BTCUSDT' },
    });
  });

  // ---------------------------------------------------------------------------
  // placeOrder: BUY MARKET
  // ---------------------------------------------------------------------------

  it('placeOrder BUY MARKET sends correct request', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 123456,
        side: 'BUY',
        type: 'MARKET',
        status: 'FILLED',
        origQty: '0.5',
        executedQty: '0.5',
        cummulativeQuoteQty: '32500.00',
        price: '0',
        transactTime: 1700000000000,
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'MARKET',
      amount: 0.5,
    };

    const order: ExchangeOrder = await adapter.placeOrder(request);

    expect(order.id).toBe('BTCUSDT:123456');
    expect(order.exchange).toBe('binance');
    expect(order.pair).toBe('BTCUSDT');
    expect(order.side).toBe('BUY');
    expect(order.type).toBe('MARKET');
    expect(order.status).toBe('filled');
    expect(order.amount).toBe(0.5);
    expect(order.filledAmount).toBe(0.5);
    expect(order.filledPrice).toBe(65000); // 32500 / 0.5
    expect(order.externalId).toBe('123456');

    // Verify the POST was called with correct params
    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('/api/v3/order');
    expect(postUrl).toContain('side=BUY');
    expect(postUrl).toContain('type=MARKET');
    expect(postUrl).toContain('quantity=0.5');
    expect(postUrl).toContain('signature=');
  });

  // ---------------------------------------------------------------------------
  // placeOrder: SELL MARKET
  // ---------------------------------------------------------------------------

  it('placeOrder SELL MARKET sends correct side', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'ETHUSDT',
        orderId: 789012,
        side: 'SELL',
        type: 'MARKET',
        status: 'FILLED',
        origQty: '2.0',
        executedQty: '2.0',
        cummulativeQuoteQty: '7000.00',
        price: '0',
        transactTime: 1700000001000,
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'ETH/USDT',
      side: 'SELL',
      type: 'MARKET',
      amount: 2.0,
    };

    const order = await adapter.placeOrder(request);

    expect(order.side).toBe('SELL');
    expect(order.status).toBe('filled');
    expect(order.pair).toBe('ETHUSDT');
    expect(order.filledAmount).toBe(2.0);
    expect(order.filledPrice).toBe(3500); // 7000 / 2

    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('side=SELL');
    expect(postUrl).toContain('type=MARKET');
  });

  // ---------------------------------------------------------------------------
  // placeOrder: BUY LIMIT
  // ---------------------------------------------------------------------------

  it('placeOrder BUY LIMIT includes price and timeInForce', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 345678,
        side: 'BUY',
        type: 'LIMIT',
        status: 'NEW',
        origQty: '1.0',
        executedQty: '0',
        cummulativeQuoteQty: '0',
        price: '60000.00',
        transactTime: 1700000002000,
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 1.0,
      price: 60000,
    };

    const order = await adapter.placeOrder(request);

    expect(order.type).toBe('LIMIT');
    expect(order.status).toBe('submitted'); // NEW -> submitted
    expect(order.price).toBe(60000);
    expect(order.filledAmount).toBe(0);

    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('type=LIMIT');
    expect(postUrl).toContain('price=60000');
    expect(postUrl).toContain('timeInForce=GTC');
  });

  it('placeOrder LIMIT without price throws error', async () => {
    const request: PlaceOrderRequest = {
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 1.0,
      // No price!
    };

    await expect(adapter.placeOrder(request)).rejects.toThrow('LIMIT orders require a price');
  });

  // ---------------------------------------------------------------------------
  // placeOrder: status mapping
  // ---------------------------------------------------------------------------

  it('maps Binance PARTIALLY_FILLED to partial', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 111111,
        side: 'BUY',
        type: 'LIMIT',
        status: 'PARTIALLY_FILLED',
        origQty: '1.0',
        executedQty: '0.3',
        cummulativeQuoteQty: '19500.00',
        price: '65000.00',
        transactTime: 1700000003000,
      },
    });

    const order = await adapter.placeOrder({
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 1.0,
      price: 65000,
    });

    expect(order.status).toBe('partial');
    expect(order.filledAmount).toBe(0.3);
  });

  // ---------------------------------------------------------------------------
  // getOrderStatus
  // ---------------------------------------------------------------------------

  it('getOrderStatus fetches order info', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 123456,
        side: 'BUY',
        type: 'MARKET',
        status: 'FILLED',
        origQty: '0.5',
        executedQty: '0.5',
        cummulativeQuoteQty: '32500.00',
        price: '0.00000000',
        time: 1700000000000,
        updateTime: 1700000001000,
      },
    });

    const order = await adapter.getOrderStatus('BTCUSDT:123456');

    expect(order.id).toBe('BTCUSDT:123456');
    expect(order.status).toBe('filled');
    expect(order.filledAmount).toBe(0.5);
    expect(order.filledPrice).toBe(65000);
    expect(order.createdAt).toBe(1700000000000);
    expect(order.updatedAt).toBe(1700000001000);

    const getUrl = mockAxios.get.mock.calls[0][0] as string;
    expect(getUrl).toContain('/api/v3/order');
    expect(getUrl).toContain('symbol=BTCUSDT');
    expect(getUrl).toContain('orderId=123456');
    expect(getUrl).toContain('signature=');
  });

  it('getOrderStatus without SYMBOL:ID format throws', async () => {
    await expect(adapter.getOrderStatus('123456')).rejects.toThrow(
      'getOrderStatus requires orderId in "SYMBOL:orderId" format',
    );
  });

  it('getOrderStatus maps CANCELED to cancelled', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 999,
        side: 'SELL',
        type: 'LIMIT',
        status: 'CANCELED',
        origQty: '1.0',
        executedQty: '0',
        cummulativeQuoteQty: '0',
        price: '70000.00',
        time: 1700000000000,
        updateTime: 1700000005000,
      },
    });

    const order = await adapter.getOrderStatus('BTCUSDT:999');
    expect(order.status).toBe('cancelled');
  });

  it('getOrderStatus maps EXPIRED to expired', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        symbol: 'ETHUSDT',
        orderId: 888,
        side: 'BUY',
        type: 'LIMIT',
        status: 'EXPIRED',
        origQty: '5.0',
        executedQty: '0',
        cummulativeQuoteQty: '0',
        price: '3000.00',
        time: 1700000000000,
        updateTime: 1700000010000,
      },
    });

    const order = await adapter.getOrderStatus('ETHUSDT:888');
    expect(order.status).toBe('expired');
  });

  // ---------------------------------------------------------------------------
  // getBalances (unified)
  // ---------------------------------------------------------------------------

  it('getBalances returns Map of assets', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        balances: [
          { asset: 'BTC', free: '1.5', locked: '0.2' },
          { asset: 'USDT', free: '10000', locked: '0' },
          { asset: 'ETH', free: '0', locked: '0' }, // zero, should be skipped
        ],
      },
    });

    const balances = await adapter.getBalances();

    expect(balances).toBeInstanceOf(Map);
    expect(balances.size).toBe(2);
    expect(balances.get('BTC')).toEqual({ free: 1.5, locked: 0.2 });
    expect(balances.get('USDT')).toEqual({ free: 10000, locked: 0 });
    expect(balances.has('ETH')).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // cancelOrder (unified - delegates to existing implementation)
  // ---------------------------------------------------------------------------

  it('cancelOrder sends DELETE request', async () => {
    mockAxios.delete.mockResolvedValueOnce({ data: {} });

    await adapter.cancelOrder('BTCUSDT:12345');

    const deleteUrl = mockAxios.delete.mock.calls[0][0] as string;
    expect(deleteUrl).toContain('/api/v3/order');
    expect(deleteUrl).toContain('symbol=BTCUSDT');
    expect(deleteUrl).toContain('orderId=12345');
  });

  it('cancelOrder without SYMBOL:ID format throws', async () => {
    await expect(adapter.cancelOrder('12345')).rejects.toThrow(
      'cancelOrder requires orderId in "SYMBOL:orderId" format',
    );
  });

  // ---------------------------------------------------------------------------
  // getOrderBook
  // ---------------------------------------------------------------------------

  it('getOrderBook with depth parameter', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        bids: [['65000', '1.0'], ['64999', '0.5']],
        asks: [['65001', '2.0'], ['65002', '1.5']],
      },
    });

    const book = await adapter.getOrderBook('BTC/USDT', 10);

    expect(book.bids).toHaveLength(2);
    expect(book.asks).toHaveLength(2);
    expect(book.bids[0]).toEqual({ price: 65000, amount: 1.0 });
    expect(book.asks[0]).toEqual({ price: 65001, amount: 2.0 });
    expect(book.timestamp).toBeGreaterThan(0);

    expect(mockAxios.get).toHaveBeenCalledWith('/api/v3/depth', {
      params: { symbol: 'BTC/USDT'.replace('/', '').toUpperCase(), limit: 10 },
    });
  });
});
