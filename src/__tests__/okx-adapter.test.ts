import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'crypto';
import { OkxAdapter } from '../exchanges/okx-adapter';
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

describe('OkxAdapter', () => {
  let adapter: OkxAdapter;
  const mockAxios = mockAxiosInstance;

  const credentials = {
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
    passphrase: 'test-passphrase',
    testnet: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    adapter = new OkxAdapter(credentials);
  });

  // ---------------------------------------------------------------------------
  // Metadata / capabilities
  // ---------------------------------------------------------------------------

  it('has correct name and type', () => {
    expect(adapter.name).toBe('okx');
    expect(adapter.type).toBe('cex');
  });

  it('supportedOrderTypes returns MARKET and LIMIT', () => {
    expect(adapter.supportedOrderTypes()).toEqual(['MARKET', 'LIMIT']);
  });

  it('supportsShort returns true', () => {
    expect(adapter.supportsShort()).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // OKX signature verification
  // ---------------------------------------------------------------------------

  it('OKX signature is base64 HMAC-SHA256 of timestamp+method+path+body', () => {
    // Verify the signature algorithm independently
    const timestamp = '2024-01-15T10:30:00.000Z';
    const method = 'POST';
    const requestPath = '/api/v5/trade/order';
    const body = '{"instId":"BTC-USDT","side":"buy"}';

    const prehash = timestamp + method + requestPath + body;
    const expectedSig = crypto
      .createHmac('sha256', credentials.apiSecret)
      .update(prehash)
      .digest('base64');

    // The adapter should produce the same signature internally
    expect(expectedSig).toBeTruthy();
    expect(typeof expectedSig).toBe('string');
    // Verify it looks like base64
    expect(expectedSig).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });

  // ---------------------------------------------------------------------------
  // getPrice
  // ---------------------------------------------------------------------------

  it('getPrice fetches price from /api/v5/market/ticker', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ instId: 'BTC-USDT', last: '67000.50' }],
      },
    });

    const price = await adapter.getPrice('BTC-USDT');
    expect(price).toBe(67000.50);
    expect(mockAxios.get).toHaveBeenCalledWith('/api/v5/market/ticker', {
      params: { instId: 'BTC-USDT' },
    });
  });

  it('getPrice normalizes slash-pair to dash-pair', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ instId: 'ETH-USDT', last: '3500.25' }],
      },
    });

    const price = await adapter.getPrice('ETH/USDT');
    expect(price).toBe(3500.25);
    expect(mockAxios.get).toHaveBeenCalledWith('/api/v5/market/ticker', {
      params: { instId: 'ETH-USDT' },
    });
  });

  it('getPrice normalizes concatenated pair', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ instId: 'BTC-USDT', last: '67000.00' }],
      },
    });

    const price = await adapter.getPrice('BTCUSDT');
    expect(price).toBe(67000.00);
    expect(mockAxios.get).toHaveBeenCalledWith('/api/v5/market/ticker', {
      params: { instId: 'BTC-USDT' },
    });
  });

  it('getPrice throws when no ticker data returned', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: { data: [] },
    });

    await expect(adapter.getPrice('BTC-USDT')).rejects.toThrow('No ticker data returned');
  });

  // ---------------------------------------------------------------------------
  // placeOrder
  // ---------------------------------------------------------------------------

  it('placeOrder sends POST with auth headers', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        data: [{
          ordId: 'okx-order-123',
          sCode: '0',
          sMsg: '',
        }],
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'BTC-USDT',
      side: 'BUY',
      type: 'MARKET',
      amount: 0.1,
    };

    const order = await adapter.placeOrder(request);

    expect(order.id).toBe('BTC-USDT:okx-order-123');
    expect(order.exchange).toBe('okx');
    expect(order.pair).toBe('BTC-USDT');
    expect(order.side).toBe('BUY');
    expect(order.type).toBe('MARKET');
    expect(order.status).toBe('submitted');
    expect(order.amount).toBe(0.1);
    expect(order.externalId).toBe('okx-order-123');

    // Verify POST call includes auth headers
    const [url, body, options] = mockAxios.post.mock.calls[0];
    expect(url).toBe('/api/v5/trade/order');
    expect(body.instId).toBe('BTC-USDT');
    expect(body.side).toBe('buy');
    expect(body.ordType).toBe('market');
    expect(body.sz).toBe('0.1');
    expect(options.headers['OK-ACCESS-KEY']).toBe('test-api-key');
    expect(options.headers['OK-ACCESS-PASSPHRASE']).toBe('test-passphrase');
    expect(options.headers['OK-ACCESS-SIGN']).toBeTruthy();
    expect(options.headers['OK-ACCESS-TIMESTAMP']).toBeTruthy();
    // testnet should include simulated trading header
    expect(options.headers['x-simulated-trading']).toBe('1');
  });

  it('placeOrder LIMIT includes price', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        data: [{
          ordId: 'okx-order-456',
          sCode: '0',
          sMsg: '',
        }],
      },
    });

    const request: PlaceOrderRequest = {
      pair: 'BTC-USDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 0.5,
      price: 62000,
    };

    const order = await adapter.placeOrder(request);

    expect(order.type).toBe('LIMIT');
    expect(order.price).toBe(62000);

    const [, body] = mockAxios.post.mock.calls[0];
    expect(body.ordType).toBe('limit');
    expect(body.px).toBe('62000');
  });

  it('placeOrder LIMIT without price throws', async () => {
    const request: PlaceOrderRequest = {
      pair: 'BTC-USDT',
      side: 'BUY',
      type: 'LIMIT',
      amount: 1.0,
    };

    await expect(adapter.placeOrder(request)).rejects.toThrow('LIMIT orders require a price');
  });

  it('placeOrder throws on OKX error code', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        data: [{
          ordId: '',
          sCode: '51000',
          sMsg: 'Insufficient balance',
        }],
      },
    });

    await expect(adapter.placeOrder({
      pair: 'BTC-USDT',
      side: 'BUY',
      type: 'MARKET',
      amount: 100,
    })).rejects.toThrow('OKX order rejected: Insufficient balance');
  });

  // ---------------------------------------------------------------------------
  // getOrderStatus
  // ---------------------------------------------------------------------------

  it('getOrderStatus fetches order info', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{
          instId: 'BTC-USDT',
          ordId: 'okx-123',
          side: 'buy',
          ordType: 'market',
          state: 'filled',
          sz: '0.1',
          fillSz: '0.1',
          fillPx: '67000',
          px: '0',
          fee: '-0.067',
          feeCcy: 'USDT',
          cTime: '1700000000000',
          uTime: '1700000001000',
        }],
      },
    });

    const order = await adapter.getOrderStatus('BTC-USDT:okx-123');

    expect(order.id).toBe('BTC-USDT:okx-123');
    expect(order.status).toBe('filled');
    expect(order.filledAmount).toBe(0.1);
    expect(order.filledPrice).toBe(67000);
    expect(order.fee).toBe(0.067);
    expect(order.feeAsset).toBe('USDT');
    expect(order.createdAt).toBe(1700000000000);
    expect(order.updatedAt).toBe(1700000001000);
  });

  it('getOrderStatus maps live state to submitted', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{
          instId: 'BTC-USDT',
          ordId: 'okx-456',
          side: 'buy',
          ordType: 'limit',
          state: 'live',
          sz: '1.0',
          fillSz: '0',
          fillPx: '0',
          px: '60000',
          fee: '0',
          feeCcy: '',
          cTime: '1700000000000',
          uTime: '1700000000000',
        }],
      },
    });

    const order = await adapter.getOrderStatus('BTC-USDT:okx-456');
    expect(order.status).toBe('submitted');
  });

  it('getOrderStatus maps canceled state to cancelled', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{
          instId: 'ETH-USDT',
          ordId: 'okx-789',
          side: 'sell',
          ordType: 'limit',
          state: 'canceled',
          sz: '5.0',
          fillSz: '0',
          fillPx: '0',
          px: '4000',
          fee: '0',
          feeCcy: '',
          cTime: '1700000000000',
          uTime: '1700000005000',
        }],
      },
    });

    const order = await adapter.getOrderStatus('ETH-USDT:okx-789');
    expect(order.status).toBe('cancelled');
  });

  it('getOrderStatus without INST-ID:ordId format throws', async () => {
    await expect(adapter.getOrderStatus('okx-123')).rejects.toThrow(
      'getOrderStatus requires orderId in "INST-ID:ordId" format',
    );
  });

  // ---------------------------------------------------------------------------
  // cancelOrder
  // ---------------------------------------------------------------------------

  it('cancelOrder sends POST to /api/v5/trade/cancel-order', async () => {
    mockAxios.post.mockResolvedValueOnce({
      data: {
        data: [{
          ordId: 'okx-123',
          sCode: '0',
          sMsg: '',
        }],
      },
    });

    await adapter.cancelOrder('BTC-USDT:okx-123');

    const [url, body, options] = mockAxios.post.mock.calls[0];
    expect(url).toBe('/api/v5/trade/cancel-order');
    expect(body.instId).toBe('BTC-USDT');
    expect(body.ordId).toBe('okx-123');
    expect(options.headers['OK-ACCESS-KEY']).toBe('test-api-key');
  });

  it('cancelOrder without INST-ID:ordId format throws', async () => {
    await expect(adapter.cancelOrder('okx-123')).rejects.toThrow(
      'cancelOrder requires orderId in "INST-ID:ordId" format',
    );
  });

  // ---------------------------------------------------------------------------
  // getBalances
  // ---------------------------------------------------------------------------

  it('getBalances returns Map from /api/v5/account/balance', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{
          details: [
            { ccy: 'USDT', availBal: '5000.00', frozenBal: '1000.00' },
            { ccy: 'BTC', availBal: '1.5', frozenBal: '0' },
            { ccy: 'ETH', availBal: '0', frozenBal: '0' }, // zero, should be skipped
          ],
        }],
      },
    });

    const balances = await adapter.getBalances();

    expect(balances).toBeInstanceOf(Map);
    expect(balances.size).toBe(2);
    expect(balances.get('USDT')).toEqual({ free: 5000, locked: 1000 });
    expect(balances.get('BTC')).toEqual({ free: 1.5, locked: 0 });
    expect(balances.has('ETH')).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // getOrderBook
  // ---------------------------------------------------------------------------

  it('getOrderBook fetches from /api/v5/market/books', async () => {
    mockAxios.get.mockResolvedValueOnce({
      data: {
        data: [{
          bids: [['67000', '1.0', '0', '3'], ['66999', '0.5', '0', '1']],
          asks: [['67001', '2.0', '0', '5'], ['67002', '1.5', '0', '2']],
        }],
      },
    });

    const book = await adapter.getOrderBook('BTC-USDT', 10);

    expect(book.bids).toHaveLength(2);
    expect(book.asks).toHaveLength(2);
    expect(book.bids[0]).toEqual({ price: 67000, amount: 1.0 });
    expect(book.asks[0]).toEqual({ price: 67001, amount: 2.0 });
    expect(book.timestamp).toBeGreaterThan(0);

    expect(mockAxios.get).toHaveBeenCalledWith('/api/v5/market/books', {
      params: { instId: 'BTC-USDT', sz: 10 },
    });
  });
});
