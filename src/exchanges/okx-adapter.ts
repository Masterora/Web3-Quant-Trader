import crypto from 'crypto';
import axios, { AxiosInstance } from 'axios';
import { getLogger } from '../utils/logger';
import {
  IUnifiedExchangeAdapter,
  ExchangeOrder,
  PlaceOrderRequest,
  OrderBookSnapshot,
} from './interfaces';

/**
 * OKX credentials including the required passphrase.
 */
export interface OkxCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase: string;
  testnet?: boolean;
}

/**
 * OKX Exchange Adapter (v5 API).
 *
 * Supports spot and futures trading via the OKX v5 REST API.
 * Auth uses HMAC-SHA256 with base64 encoding and a passphrase header.
 *
 * Sign format: timestamp + method + requestPath + body -> HMAC-SHA256 -> base64
 *
 * Implements the IUnifiedExchangeAdapter interface.
 */
export class OkxAdapter implements IUnifiedExchangeAdapter {
  readonly name = 'okx';
  readonly type = 'cex' as const;

  private client: AxiosInstance;
  private logger = getLogger();
  private baseUrl: string;

  constructor(private credentials: OkxCredentials) {
    this.baseUrl = credentials.testnet
      ? 'https://www.okx.com' // OKX uses simulated trading flag, not separate URL
      : 'https://www.okx.com';

    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 10_000,
    });

    this.logger.info(`OKX adapter initialized (testnet: ${!!credentials.testnet})`);
  }

  // ---------------------------------------------------------------------------
  // Auth helpers
  // ---------------------------------------------------------------------------

  /**
   * Generate the OKX API signature.
   * Sign = base64(HMAC-SHA256(timestamp + method + requestPath + body, secretKey))
   */
  private sign(timestamp: string, method: string, requestPath: string, body: string = ''): string {
    const prehash = timestamp + method.toUpperCase() + requestPath + body;
    return crypto
      .createHmac('sha256', this.credentials.apiSecret)
      .update(prehash)
      .digest('base64');
  }

  /**
   * Build auth headers for OKX API requests.
   */
  private getAuthHeaders(method: string, requestPath: string, body: string = ''): Record<string, string> {
    const timestamp = new Date().toISOString();
    const signature = this.sign(timestamp, method, requestPath, body);

    return {
      'OK-ACCESS-KEY': this.credentials.apiKey,
      'OK-ACCESS-SIGN': signature,
      'OK-ACCESS-TIMESTAMP': timestamp,
      'OK-ACCESS-PASSPHRASE': this.credentials.passphrase,
      ...(this.credentials.testnet ? { 'x-simulated-trading': '1' } : {}),
      'Content-Type': 'application/json',
    };
  }

  /**
   * Normalize a pair string into OKX instrument format.
   * Accepts "BTC/USDT" -> "BTC-USDT" or "BTCUSDT" -> "BTC-USDT".
   */
  private normalizePair(pair: string): string {
    if (pair.includes('-')) return pair.toUpperCase();
    if (pair.includes('/')) return pair.replace('/', '-').toUpperCase();
    // Attempt to split concatenated pair (e.g. "BTCUSDT" -> "BTC-USDT")
    // Common quote currencies
    const quotes = ['USDT', 'USDC', 'BTC', 'ETH'];
    const upper = pair.toUpperCase();
    for (const q of quotes) {
      if (upper.endsWith(q) && upper.length > q.length) {
        return `${upper.slice(0, -q.length)}-${q}`;
      }
    }
    return upper;
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: metadata
  // ---------------------------------------------------------------------------

  supportedOrderTypes(): ('MARKET' | 'LIMIT')[] {
    return ['MARKET', 'LIMIT'];
  }

  supportsShort(): boolean {
    return true;
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getPrice
  // ---------------------------------------------------------------------------

  async getPrice(pair: string): Promise<number> {
    const instId = this.normalizePair(pair);
    try {
      this.logger.debug(`Fetching OKX price for ${instId}`);
      const response = await this.client.get('/api/v5/market/ticker', {
        params: { instId },
      });

      const data = response.data?.data;
      if (!data || data.length === 0) {
        throw new Error(`No ticker data returned for ${instId}`);
      }

      const price = parseFloat(data[0].last);
      this.logger.debug(`OKX price ${instId}: ${price}`);
      return price;
    } catch (err: any) {
      this.logger.error(`Failed to get OKX price for ${instId}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getOrderBook
  // ---------------------------------------------------------------------------

  async getOrderBook(pair: string, depth: number = 20): Promise<OrderBookSnapshot> {
    const instId = this.normalizePair(pair);
    try {
      this.logger.debug(`Fetching OKX order book for ${instId} (depth: ${depth})`);
      const response = await this.client.get('/api/v5/market/books', {
        params: { instId, sz: depth },
      });

      const bookData = response.data?.data?.[0];
      if (!bookData) {
        throw new Error(`No order book data returned for ${instId}`);
      }

      const bids = (bookData.bids as string[][]).map(([p, a]) => ({
        price: parseFloat(p),
        amount: parseFloat(a),
      }));
      const asks = (bookData.asks as string[][]).map(([p, a]) => ({
        price: parseFloat(p),
        amount: parseFloat(a),
      }));

      return { bids, asks, timestamp: Date.now() };
    } catch (err: any) {
      this.logger.error(`Failed to fetch OKX order book: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: placeOrder
  // ---------------------------------------------------------------------------

  async placeOrder(request: PlaceOrderRequest): Promise<ExchangeOrder> {
    const instId = this.normalizePair(request.pair);

    try {
      this.logger.info(
        `Placing OKX ${request.type} ${request.side} order: ${request.amount} on ${instId}`,
      );

      const body: Record<string, string> = {
        instId,
        tdMode: 'cash', // cash for spot, cross/isolated for futures
        side: request.side.toLowerCase(),
        ordType: request.type === 'MARKET' ? 'market' : 'limit',
        sz: request.amount.toString(),
      };

      if (request.type === 'LIMIT') {
        if (request.price == null) {
          throw new Error('LIMIT orders require a price');
        }
        body.px = request.price.toString();
      }

      const bodyStr = JSON.stringify(body);
      const requestPath = '/api/v5/trade/order';
      const headers = this.getAuthHeaders('POST', requestPath, bodyStr);

      const response = await this.client.post(requestPath, body, { headers });

      const respData = response.data?.data;
      if (!respData || respData.length === 0) {
        const msg = response.data?.msg || 'Unknown error';
        throw new Error(`OKX order failed: ${msg}`);
      }

      const orderData = respData[0];
      if (orderData.sCode !== '0') {
        throw new Error(`OKX order rejected: ${orderData.sMsg}`);
      }

      const ordId = orderData.ordId;
      this.logger.info(`OKX order placed: ordId=${ordId}, instId=${instId}`);

      return {
        id: `${instId}:${ordId}`,
        exchange: 'okx',
        pair: instId,
        side: request.side,
        type: request.type,
        status: 'submitted',
        price: request.price ?? 0,
        amount: request.amount,
        filledAmount: 0,
        filledPrice: 0,
        fee: 0,
        feeAsset: '',
        externalId: ordId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
    } catch (err: any) {
      this.logger.error(`OKX placeOrder failed for ${instId}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getOrderStatus
  // ---------------------------------------------------------------------------

  async getOrderStatus(orderId: string): Promise<ExchangeOrder> {
    const [instId, okxOrderId] = orderId.includes(':')
      ? orderId.split(':')
      : ['', orderId];

    if (!instId) {
      throw new Error(
        'getOrderStatus requires orderId in "INST-ID:ordId" format (e.g. "BTC-USDT:12345")',
      );
    }

    try {
      this.logger.debug(`Fetching OKX order status: ${orderId}`);

      const requestPath = `/api/v5/trade/order?instId=${instId}&ordId=${okxOrderId}`;
      const headers = this.getAuthHeaders('GET', requestPath);

      const response = await this.client.get(requestPath, { headers });

      const respData = response.data?.data;
      if (!respData || respData.length === 0) {
        throw new Error(`No order data returned for ${orderId}`);
      }

      const data = respData[0];
      return this.mapOkxOrder(data, instId);
    } catch (err: any) {
      this.logger.error(`Failed to get OKX order status for ${orderId}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: cancelOrder
  // ---------------------------------------------------------------------------

  async cancelOrder(orderId: string): Promise<void> {
    const [instId, okxOrderId] = orderId.includes(':')
      ? orderId.split(':')
      : ['', orderId];

    if (!instId) {
      throw new Error('cancelOrder requires orderId in "INST-ID:ordId" format (e.g. "BTC-USDT:12345")');
    }

    try {
      this.logger.info(`Cancelling OKX order: ${orderId}`);

      const body = { instId, ordId: okxOrderId };
      const bodyStr = JSON.stringify(body);
      const requestPath = '/api/v5/trade/cancel-order';
      const headers = this.getAuthHeaders('POST', requestPath, bodyStr);

      const response = await this.client.post(requestPath, body, { headers });

      const respData = response.data?.data;
      if (respData && respData[0]?.sCode !== '0') {
        throw new Error(`OKX cancel failed: ${respData[0]?.sMsg}`);
      }

      this.logger.info(`OKX order cancelled: ${orderId}`);
    } catch (err: any) {
      this.logger.error(`Failed to cancel OKX order ${orderId}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getBalances
  // ---------------------------------------------------------------------------

  async getBalances(): Promise<Map<string, { free: number; locked: number }>> {
    try {
      this.logger.debug('Fetching OKX balances');

      const requestPath = '/api/v5/account/balance';
      const headers = this.getAuthHeaders('GET', requestPath);

      const response = await this.client.get(requestPath, { headers });

      const result = new Map<string, { free: number; locked: number }>();

      const data = response.data?.data;
      if (!data || data.length === 0) return result;

      const details = data[0].details as {
        ccy: string;
        availBal: string;
        frozenBal: string;
      }[];

      for (const d of details) {
        const free = parseFloat(d.availBal);
        const locked = parseFloat(d.frozenBal);
        if (free === 0 && locked === 0) continue;
        result.set(d.ccy, { free, locked });
      }

      this.logger.debug(`OKX balances fetched: ${result.size} assets`);
      return result;
    } catch (err: any) {
      this.logger.error(`Failed to fetch OKX balances: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Map an OKX order response to our ExchangeOrder interface.
   */
  private mapOkxOrder(data: any, instId: string): ExchangeOrder {
    const ordId = data.ordId;
    const status = this.mapOkxStatus(data.state);

    const fillSz = parseFloat(data.fillSz ?? data.accFillSz ?? '0');
    const fillPx = parseFloat(data.fillPx ?? data.avgPx ?? '0');

    return {
      id: `${instId}:${ordId}`,
      exchange: 'okx',
      pair: instId,
      side: (data.side?.toUpperCase() ?? 'BUY') as 'BUY' | 'SELL',
      type: data.ordType === 'limit' ? 'LIMIT' : 'MARKET',
      status,
      price: parseFloat(data.px ?? '0'),
      amount: parseFloat(data.sz ?? '0'),
      filledAmount: fillSz,
      filledPrice: fillPx,
      fee: Math.abs(parseFloat(data.fee ?? '0')),
      feeAsset: data.feeCcy ?? '',
      externalId: ordId,
      createdAt: parseInt(data.cTime ?? '0', 10) || Date.now(),
      updatedAt: parseInt(data.uTime ?? '0', 10) || Date.now(),
    };
  }

  /**
   * Map OKX order state to our unified status.
   */
  private mapOkxStatus(state?: string): ExchangeOrder['status'] {
    switch (state) {
      case 'live':
        return 'submitted';
      case 'partially_filled':
        return 'partial';
      case 'filled':
        return 'filled';
      case 'canceled':
        return 'cancelled';
      case 'mmp_canceled':
        return 'cancelled';
      default:
        return 'pending';
    }
  }
}
