import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BinanceFuturesAdapter } from '../exchanges/binance-futures-adapter';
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

describe('BinanceFuturesAdapter', () => {
  let adapter: BinanceFuturesAdapter;
  const mockAxios = mockAxiosInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    adapter = new BinanceFuturesAdapter({
      apiKey: 'test-api-key',
      apiSecret: 'test-api-secret',
      testnet: true,
    });
  });

  // ---------------------------------------------------------------------------
  // Metadata / capabilities
  // ---------------------------------------------------------------------------

  it('has correct name and type', () => {
    expect(adapter.name).toBe('binance_futures');
    expect(adapter.type).toBe('cex');
  });

  it('supportedOrderTypes returns MARKET and LIMIT', () => {
    expect(adapter.supportedOrderTypes()).toEqual(['MARKET', 'LIMIT']);
  });

  it('supportsShort returns true (futures support short positions)', () => {
    expect(adapter.supportsShort()).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // getPrice
  // ---------------------------------------------------------------------------

  it('getPrice fetches price from /fapi/v1/ticker/price', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: { symbol: 'BTCUSDT', price: '67000.50' },
    });

    const price = await adapter.getPrice('BTCUSDT');
    expect(price).toBe(67000.50);
    expect(mockAxios.get).toHaveBeenCalledWith('/fapi/v1/ticker/price', {
      params: { symbol: 'BTCUSDT' },
    });
  });

  it('getPrice normalizes slash-pair', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: { symbol: 'ETHUSDT', price: '3500.25' },
    });

    const price = await adapter.getPrice('ETH/USDT');
    expect(price).toBe(3500.25);
    expect(mockAxios.get).toHaveBeenCalledWith('/fapi/v1/ticker/price', {
      params: { symbol: 'ETHUSDT' },
    });
  });

  // ---------------------------------------------------------------------------
  // setLeverage
  // ---------------------------------------------------------------------------

  it('setLeverage sends POST to /fapi/v1/leverage', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: { leverage: 10, symbol: 'BTCUSDT' },
    });

    await adapter.setLeverage('BTCUSDT', 10);

    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('/fapi/v1/leverage');
    expect(postUrl).toContain('symbol=BTCUSDT');
    expect(postUrl).toContain('leverage=10');
    expect(postUrl).toContain('signature=');
  });

  it('setLeverage normalizes pair with slash', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: { leverage: 20, symbol: 'ETHUSDT' },
    });

    await adapter.setLeverage('ETH/USDT', 20);

    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('symbol=ETHUSDT');
    expect(postUrl).toContain('leverage=20');
  });

  // ---------------------------------------------------------------------------
  // placeOrder: LONG (BUY MARKET)
  // ---------------------------------------------------------------------------

  it('placeOrder BUY MARKET (open long)', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 100001,
        side: 'BUY',
        type: 'MARKET',
        status: 'FILLED',
        origQty: '0.1',
        executedQty: '0.1',
        cumQuote: '6700.00',
        price: '0',
        updateTime: 1700000000000,
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'MARKET',
      amount: 0.1,
    };

    const order: ExchangeOrder = await adapter.placeOrder(request);

    expect(order.id).toBe('BTCUSDT:100001');
    expect(order.exchange).toBe('binance_futures');
    expect(order.pair).toBe('BTCUSDT');
    expect(order.side).toBe('BUY');
    expect(order.type).toBe('MARKET');
    expect(order.status).toBe('filled');
    expect(order.amount).toBe(0.1);
    expect(order.filledAmount).toBe(0.1);
    expect(order.filledPrice).toBe(67000); // 6700 / 0.1
    expect(order.externalId).toBe('100001');

    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('/fapi/v1/order');
    expect(postUrl).toContain('side=BUY');
    expect(postUrl).toContain('type=MARKET');
    expect(postUrl).toContain('quantity=0.1');
    expect(postUrl).toContain('signature=');
  });

  // ---------------------------------------------------------------------------
  // placeOrder: SHORT (SELL MARKET)
  // ---------------------------------------------------------------------------

  it('placeOrder SELL MARKET (open short)', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'ETHUSDT',
        orderId: 200001,
        side: 'SELL',
        type: 'MARKET',
        status: 'FILLED',
        origQty: '5.0',
        executedQty: '5.0',
        cumQuote: '17500.00',
        price: '0',
        updateTime: 1700000001000,
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'ETH/USDT',
      side: 'SELL',
      type: 'MARKET',
      amount: 5.0,
    };

    const order = await adapter.placeOrder(request);

    expect(order.side).toBe('SELL');
    expect(order.status).toBe('filled');
    expect(order.pair).toBe('ETHUSDT');
    expect(order.filledAmount).toBe(5.0);
    expect(order.filledPrice).toBe(3500); // 17500 / 5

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
        orderId: 300001,
        side: 'BUY',
        type: 'LIMIT',
        status: 'NEW',
        origQty: '0.5',
        executedQty: '0',
        cumQuote: '0',
        price: '62000.00',
        updateTime: 1700000002000,
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 0.5,
      price: 62000,
    };

    const order = await adapter.placeOrder(request);

    expect(order.type).toBe('LIMIT');
    expect(order.status).toBe('submitted');
    expect(order.price).toBe(62000);
    expect(order.filledAmount).toBe(0);

    const postUrl = mockAxios.post.mock.calls[0][0] as string;
    expect(postUrl).toContain('type=LIMIT');
    expect(postUrl).toContain('price=62000');
    expect(postUrl).toContain('timeInForce=GTC');
  });

  it('placeOrder LIMIT without price throws error', async () => {
    const request: PlaceOrderRequest = {
      pair: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 1.0,
    };

    await expect(adapter.placeOrder(request)).rejects.toThrow('LIMIT orders require a price');
  });

  // ---------------------------------------------------------------------------
  // placeOrder: status mapping
  // ---------------------------------------------------------------------------

  it('maps PARTIALLY_FILLED to partial', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 400001,
        side: 'BUY',
        type: 'LIMIT',
        status: 'PARTIALLY_FILLED',
        origQty: '1.0',
        executedQty: '0.3',
        cumQuote: '19500.00',
        price: '65000.00',
        updateTime: 1700000003000,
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

  it('getOrderStatus fetches order info from /fapi/v1/order', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        symbol: 'BTCUSDT',
        orderId: 100001,
        side: 'BUY',
        type: 'MARKET',
        status: 'FILLED',
        origQty: '0.1',
        executedQty: '0.1',
        cumQuote: '6700.00',
        price: '0',
        time: 1700000000000,
        updateTime: 1700000001000,
      },
    });

    const order = await adapter.getOrderStatus('BTCUSDT:100001');

    expect(order.id).toBe('BTCUSDT:100001');
    expect(order.status).toBe('filled');
    expect(order.filledAmount).toBe(0.1);
    expect(order.filledPrice).toBe(67000);

    const getUrl = mockAxios.get.mock.calls[0][0] as string;
    expect(getUrl).toContain('/fapi/v1/order');
    expect(getUrl).toContain('symbol=BTCUSDT');
    expect(getUrl).toContain('orderId=100001');
    expect(getUrl).toContain('signature=');
  });

  it('getOrderStatus without SYMBOL:ID format throws', async () => {
    await expect(adapter.getOrderStatus('100001')).rejects.toThrow(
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
        cumQuote: '0',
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
        cumQuote: '0',
        price: '3000.00',
        time: 1700000000000,
        updateTime: 1700000010000,
      },
    });

    const order = await adapter.getOrderStatus('ETHUSDT:888');
    expect(order.status).toBe('expired');
  });

  // ---------------------------------------------------------------------------
  // cancelOrder
  // ---------------------------------------------------------------------------

  it('cancelOrder sends DELETE to /fapi/v1/order', async () => {
    mockAxios.delete.mockResolvedValueOnce({ data: {} });

    await adapter.cancelOrder('BTCUSDT:12345');

    const deleteUrl = mockAxios.delete.mock.calls[0][0] as string;
    expect(deleteUrl).toContain('/fapi/v1/order');
    expect(deleteUrl).toContain('symbol=BTCUSDT');
    expect(deleteUrl).toContain('orderId=12345');
    expect(deleteUrl).toContain('signature=');
  });

  it('cancelOrder without SYMBOL:ID format throws', async () => {
    await expect(adapter.cancelOrder('12345')).rejects.toThrow(
      'cancelOrder requires orderId in "SYMBOL:orderId" format',
    );
  });

  // ---------------------------------------------------------------------------
  // getBalances
  // ---------------------------------------------------------------------------

  it('getBalances returns Map from /fapi/v2/balance', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: [
        { asset: 'USDT', availableBalance: '5000.00', balance: '6000.00' },
        { asset: 'BNB', availableBalance: '10.0', balance: '10.0' },
        { asset: 'BTC', availableBalance: '0', balance: '0' }, // zero, should be skipped
      ],
    });

    const balances = await adapter.getBalances();

    expect(balances).toBeInstanceOf(Map);
    expect(balances.size).toBe(2);
    expect(balances.get('USDT')).toEqual({ free: 5000, locked: 1000 });
    expect(balances.get('BNB')).toEqual({ free: 10, locked: 0 });
    expect(balances.has('BTC')).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // getOrderBook
  // ---------------------------------------------------------------------------

  it('getOrderBook fetches from /fapi/v1/depth', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        bids: [['67000', '1.0'], ['66999', '0.5']],
        asks: [['67001', '2.0'], ['67002', '1.5']],
      },
    });

    const book = await adapter.getOrderBook('BTCUSDT', 10);

    expect(book.bids).toHaveLength(2);
    expect(book.asks).toHaveLength(2);
    expect(book.bids[0]).toEqual({ price: 67000, amount: 1.0 });
    expect(book.asks[0]).toEqual({ price: 67001, amount: 2.0 });
    expect(book.timestamp).toBeGreaterThan(0);

    expect(mockAxios.get).toHaveBeenCalledWith('/fapi/v1/depth', {
      params: { symbol: 'BTCUSDT', limit: 10 },
    });
  });
});
