import crypto from 'crypto';
import axios, { AxiosInstance } from 'axios';
import { getLogger } from '../utils/logger';
import {
  IUnifiedExchangeAdapter,
  ExchangeOrder,
  PlaceOrderRequest,
  OrderBookSnapshot,
} from './interfaces';
import { CexCredentials } from './base-cex-adapter';

/**
 * Binance Futures (USDT-M Perpetuals) adapter.
 *
 * Uses the Binance Futures REST API via `/fapi/v1/`.
 * Authenticated endpoints are signed with HMAC-SHA256.
 *
 * Implements the IUnifiedExchangeAdapter interface.
 */
export class BinanceFuturesAdapter implements IUnifiedExchangeAdapter {
  readonly name = 'binance_futures';
  readonly type = 'cex' as const;

  private client: AxiosInstance;
  private logger = getLogger();
  private baseUrl: string;

  constructor(private credentials: CexCredentials) {
    this.baseUrl = credentials.testnet
      ? 'https://testnet.binancefuture.com'
      : 'https://fapi.binance.com';

    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 10_000,
      headers: {
        'X-MBX-APIKEY': credentials.apiKey,
      },
    });

    this.logger.info(`Binance Futures adapter initialized (testnet: ${!!credentials.testnet})`);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * Build an HMAC-SHA256 signature for Binance signed endpoints.
   */
  private sign(queryString: string): string {
    return crypto
      .createHmac('sha256', this.credentials.apiSecret)
      .update(queryString)
      .digest('hex');
  }

  /**
   * Normalize a pair string into a Binance symbol.
   * Accepts "BTC/USDT" or "BTCUSDT" formats.
   */
  private normalizePair(pair: string): string {
    return pair.includes('/') ? pair.replace('/', '').toUpperCase() : pair.toUpperCase();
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
    const symbol = this.normalizePair(pair);
    try {
      this.logger.debug(`Fetching Binance Futures price for ${symbol}`);
      const response = await this.client.get('/fapi/v1/ticker/price', {
        params: { symbol },
      });
      const price = parseFloat(response.data.price);
      this.logger.debug(`Binance Futures price ${symbol}: ${price}`);
      return price;
    } catch (err: any) {
      this.logger.error(`Failed to get Binance Futures price for ${symbol}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getOrderBook
  // ---------------------------------------------------------------------------

  async getOrderBook(pair: string, depth: number = 20): Promise<OrderBookSnapshot> {
    const symbol = this.normalizePair(pair);
    try {
      this.logger.debug(`Fetching Binance Futures order book for ${symbol} (depth: ${depth})`);
      const response = await this.client.get('/fapi/v1/depth', {
        params: { symbol, limit: depth },
      });

      const bids = (response.data.bids as string[][]).map(([p, a]) => ({
        price: parseFloat(p),
        amount: parseFloat(a),
      }));
      const asks = (response.data.asks as string[][]).map(([p, a]) => ({
        price: parseFloat(p),
        amount: parseFloat(a),
      }));

      return { bids, asks, timestamp: Date.now() };
    } catch (err: any) {
      this.logger.error(`Failed to fetch Binance Futures order book: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Futures-specific: setLeverage
  // ---------------------------------------------------------------------------

  /**
   * Set the leverage for a given symbol on Binance Futures.
   * @param symbol - Trading pair symbol (e.g. "BTCUSDT")
   * @param leverage - Leverage value (1-125)
   */
  async setLeverage(symbol: string, leverage: number): Promise<void> {
    const normalizedSymbol = this.normalizePair(symbol);
    try {
      this.logger.info(`Setting leverage for ${normalizedSymbol} to ${leverage}x`);

      const timestamp = Date.now();
      const params: Record<string, string> = {
        symbol: normalizedSymbol,
        leverage: leverage.toString(),
        timestamp: timestamp.toString(),
      };

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      await this.client.post(`/fapi/v1/leverage?${queryString}&signature=${signature}`);

      this.logger.info(`Leverage set for ${normalizedSymbol}: ${leverage}x`);
    } catch (err: any) {
      this.logger.error(`Failed to set leverage for ${normalizedSymbol}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: placeOrder
  // ---------------------------------------------------------------------------

  /**
   * Place an order on Binance Futures.
   * Supports BUY/SELL (long/short), MARKET/LIMIT order types.
   *
   * For futures:
   * - BUY + LONG = open long / close short
   * - SELL + SHORT = open short / close long
   */
  async placeOrder(request: PlaceOrderRequest): Promise<ExchangeOrder> {
    const symbol = this.normalizePair(request.pair);

    try {
      this.logger.info(
        `Placing Binance Futures ${request.type} ${request.side} order: ${request.amount} on ${symbol}`,
      );

      const timestamp = Date.now();

      const params: Record<string, string> = {
        symbol,
        side: request.side,
        type: request.type,
        timestamp: timestamp.toString(),
      };

      if (request.type === 'MARKET') {
        params.quantity = request.amount.toString();
      } else if (request.type === 'LIMIT') {
        if (request.price == null) {
          throw new Error('LIMIT orders require a price');
        }
        params.quantity = request.amount.toString();
        params.price = request.price.toString();
        params.timeInForce = 'GTC';
      }

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      const response = await this.client.post(
        `/fapi/v1/order?${queryString}&signature=${signature}`,
      );

      const data = response.data;
      const orderId = data.orderId?.toString() ?? `local-${timestamp}`;

      this.logger.info(`Binance Futures order placed: orderId=${orderId}, symbol=${symbol}`);

      return this.mapFuturesOrder(data, symbol, `local-${timestamp}`);
    } catch (err: any) {
      this.logger.error(`Binance Futures placeOrder failed for ${symbol}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getOrderStatus
  // ---------------------------------------------------------------------------

  /**
   * Query order status from Binance Futures.
   * Expects orderId in "SYMBOL:orderId" format (e.g. "BTCUSDT:12345").
   */
  async getOrderStatus(orderId: string): Promise<ExchangeOrder> {
    const [symbol, futuresOrderId] = orderId.includes(':')
      ? orderId.split(':')
      : ['', orderId];

    if (!symbol) {
      throw new Error(
        'getOrderStatus requires orderId in "SYMBOL:orderId" format (e.g. "BTCUSDT:12345")',
      );
    }

    try {
      this.logger.debug(`Fetching Binance Futures order status: ${orderId}`);

      const timestamp = Date.now();
      const params: Record<string, string> = {
        symbol: symbol.toUpperCase(),
        orderId: futuresOrderId,
        timestamp: timestamp.toString(),
      };

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      const response = await this.client.get(
        `/fapi/v1/order?${queryString}&signature=${signature}`,
      );

      return this.mapFuturesOrder(response.data, symbol, orderId);
    } catch (err: any) {
      this.logger.error(`Failed to get Binance Futures order status for ${orderId}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: cancelOrder
  // ---------------------------------------------------------------------------

  async cancelOrder(orderId: string): Promise<void> {
    const [symbol, futuresOrderId] = orderId.includes(':')
      ? orderId.split(':')
      : ['', orderId];

    if (!symbol) {
      throw new Error('cancelOrder requires orderId in "SYMBOL:orderId" format (e.g. "BTCUSDT:12345")');
    }

    try {
      this.logger.info(`Cancelling Binance Futures order: ${orderId}`);

      const timestamp = Date.now();
      const params: Record<string, string> = {
        symbol: symbol.toUpperCase(),
        orderId: futuresOrderId,
        timestamp: timestamp.toString(),
      };

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      await this.client.delete(`/fapi/v1/order?${queryString}&signature=${signature}`);
      this.logger.info(`Binance Futures order cancelled: ${orderId}`);
    } catch (err: any) {
      this.logger.error(`Failed to cancel Binance Futures order ${orderId}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter: getBalances
  // ---------------------------------------------------------------------------

  async getBalances(): Promise<Map<string, { free: number; locked: number }>> {
    try {
      this.logger.debug('Fetching Binance Futures balances');

      const timestamp = Date.now();
      const queryString = `timestamp=${timestamp}`;
      const signature = this.sign(queryString);

      const response = await this.client.get(
        `/fapi/v2/balance?${queryString}&signature=${signature}`,
      );

      const result = new Map<string, { free: number; locked: number }>();
      for (const b of response.data as { asset: string; availableBalance: string; balance: string }[]) {
        const free = parseFloat(b.availableBalance);
        const total = parseFloat(b.balance);
        const locked = total - free;
        if (free === 0 && locked === 0) continue;
        result.set(b.asset, { free, locked });
      }

      this.logger.debug(`Binance Futures balances fetched: ${result.size} assets`);
      return result;
    } catch (err: any) {
      this.logger.error(`Failed to fetch Binance Futures balances: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Map a raw Binance Futures order response to our ExchangeOrder interface.
   */
  private mapFuturesOrder(
    data: any,
    symbol: string,
    fallbackId: string,
  ): ExchangeOrder {
    const futuresOrderId = data.orderId?.toString() ?? fallbackId;
    const status = this.mapFuturesStatus(data.status);

    const executedQty = parseFloat(data.executedQty ?? '0');
    const cumQuote = parseFloat(data.cumQuote ?? data.cumQty ?? '0');
    const filledPrice = executedQty > 0 ? cumQuote / executedQty : 0;

    return {
      id: `${symbol.toUpperCase()}:${futuresOrderId}`,
      exchange: 'binance_futures',
      pair: symbol.toUpperCase(),
      side: data.side ?? 'BUY',
      type: data.type === 'LIMIT' ? 'LIMIT' : 'MARKET',
      status,
      price: parseFloat(data.price ?? '0'),
      amount: parseFloat(data.origQty ?? '0'),
      filledAmount: executedQty,
      filledPrice,
      fee: 0,
      feeAsset: '',
      externalId: futuresOrderId,
      createdAt: data.time ?? data.updateTime ?? Date.now(),
      updatedAt: data.updateTime ?? Date.now(),
    };
  }

  /**
   * Map Binance Futures order status strings to our unified status.
   */
  private mapFuturesStatus(
    binanceStatus?: string,
  ): ExchangeOrder['status'] {
    switch (binanceStatus) {
      case 'NEW':
        return 'submitted';
      case 'PARTIALLY_FILLED':
        return 'partial';
      case 'FILLED':
        return 'filled';
      case 'CANCELED':
        return 'cancelled';
      case 'REJECTED':
        return 'failed';
      case 'EXPIRED':
      case 'EXPIRED_IN_MATCH':
        return 'expired';
      default:
        return 'pending';
    }
  }
}
