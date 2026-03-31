import crypto from 'crypto';
import axios, { AxiosInstance } from 'axios';
import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { DexQuote } from '../utils/types';
import {
  BaseCexAdapter,
  CexCredentials,
  CexBalance,
  OrderBookSnapshot,
} from './base-cex-adapter';
import {
  IUnifiedExchangeAdapter,
  ExchangeOrder,
  PlaceOrderRequest,
} from './interfaces';

/**
 * Binance CEX adapter.
 *
 * Uses the Binance REST API v3 via axios.
 * Authenticated endpoints are signed with HMAC-SHA256.
 *
 * Implements both the legacy BaseCexAdapter interface (for backward
 * compatibility) and the new IUnifiedExchangeAdapter interface.
 */
export class BinanceAdapter extends BaseCexAdapter implements IUnifiedExchangeAdapter {
  readonly name = 'binance';
  readonly network = 'binance';
  readonly type = 'cex' as const;

  private client: AxiosInstance;
  private logger = getLogger();
  private baseUrl: string;

  constructor(credentials: CexCredentials) {
    super(credentials);

    this.baseUrl = credentials.testnet
      ? 'https://testnet.binance.vision'
      : 'https://api.binance.com';

    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 10_000,
      headers: {
        'X-MBX-APIKEY': credentials.apiKey,
      },
    });

    this.logger.info(`Binance adapter initialized (testnet: ${!!credentials.testnet})`);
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
   * Convert a pair of token symbols into a Binance trading symbol.
   * e.g. ("BTC", "USDT") -> "BTCUSDT"
   */
  private toSymbol(tokenA: string, tokenB: string): string {
    return `${tokenA.toUpperCase()}${tokenB.toUpperCase()}`;
  }

  /**
   * Normalize a pair string into a Binance symbol.
   * Accepts "BTC/USDT" or "BTCUSDT" formats.
   */
  private normalizePair(pair: string): string {
    return pair.includes('/') ? pair.replace('/', '').toUpperCase() : pair.toUpperCase();
  }

  // ---------------------------------------------------------------------------
  // getPrice - overloaded for both legacy and unified signatures
  // ---------------------------------------------------------------------------

  /**
   * Unified getPrice: accepts a single pair string like "BTCUSDT" or "BTC/USDT".
   */
  getPrice(pair: string): Promise<number>;
  /**
   * Legacy getPrice: accepts separate token symbols and decimals.
   */
  getPrice(tokenA: string, tokenB: string, decimalsA: number, decimalsB: number): Promise<number>;
  async getPrice(
    tokenAOrPair: string,
    tokenB?: string,
    _decimalsA?: number,
    _decimalsB?: number,
  ): Promise<number> {
    let symbol: string;
    if (tokenB === undefined) {
      // Unified path: single pair string
      symbol = this.normalizePair(tokenAOrPair);
    } else {
      // Legacy path: separate token symbols
      symbol = this.toSymbol(tokenAOrPair, tokenB);
    }

    try {
      this.logger.debug(`Fetching Binance price for ${symbol}`);
      const response = await this.client.get('/api/v3/ticker/price', {
        params: { symbol },
      });
      const price = parseFloat(response.data.price);
      this.logger.debug(`Binance price ${symbol}: ${price}`);
      return price;
    } catch (err: any) {
      this.logger.error(`Failed to get Binance price for ${symbol}: ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // IDexAdapter-compatible methods (legacy, kept for backward compatibility)
  // ---------------------------------------------------------------------------

  async getQuote(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    decimalsIn: number,
    decimalsOut: number,
  ): Promise<DexQuote> {
    const symbol = this.toSymbol(tokenIn, tokenOut);
    try {
      this.logger.debug(`Fetching Binance quote for ${symbol}, amount: ${amountIn.toString()}`);

      // Fetch order book to simulate the fill
      const orderBook = await this.getOrderBook(symbol);

      const inputAmount = parseFloat(ethers.formatUnits(amountIn, decimalsIn));
      let remaining = inputAmount;
      let totalOutput = 0;

      // Walk through the asks to simulate a market buy
      for (const ask of orderBook.asks) {
        if (remaining <= 0) break;
        const fillAmount = Math.min(remaining, ask.amount * ask.price);
        const outputForFill = fillAmount / ask.price;
        totalOutput += outputForFill;
        remaining -= fillAmount;
      }

      if (remaining > 0) {
        this.logger.warn(`Binance quote: insufficient order-book depth for ${symbol}`);
      }

      const price = totalOutput > 0 ? inputAmount / totalOutput : 0;

      // Price impact: compare against best ask
      const bestAskPrice = orderBook.asks.length > 0 ? orderBook.asks[0].price : 0;
      const priceImpact = bestAskPrice > 0
        ? Math.abs(1 - bestAskPrice / price) * 100
        : 0;

      const outputAmountBigInt = ethers.parseUnits(
        totalOutput.toFixed(decimalsOut),
        decimalsOut,
      );

      return {
        inputAmount: amountIn,
        outputAmount: outputAmountBigInt,
        price,
        priceImpact,
        path: [tokenIn, tokenOut],
        fee: 0.1, // Binance standard spot fee: 0.1 %
      };
    } catch (err: any) {
      this.logger.error(`Failed to get Binance quote for ${symbol}: ${err.message}`);
      throw err;
    }
  }

  async swap(
    tokenIn: string,
    tokenOut: string,
    amountIn: bigint,
    _minAmountOut: bigint,
    _deadline?: number,
  ): Promise<ethers.TransactionResponse> {
    const symbol = this.toSymbol(tokenIn, tokenOut);
    try {
      this.logger.info(`Placing Binance market order: SELL ${amountIn.toString()} on ${symbol}`);

      const timestamp = Date.now();
      const params: Record<string, string> = {
        symbol,
        side: 'BUY',
        type: 'MARKET',
        quoteOrderQty: amountIn.toString(),
        timestamp: timestamp.toString(),
      };

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      const response = await this.client.post(
        `/api/v3/order?${queryString}&signature=${signature}`,
      );

      const orderId = response.data.orderId?.toString() ?? 'unknown';
      this.logger.info(`Binance order placed: orderId=${orderId}, symbol=${symbol}`);

      // Return a pseudo TransactionResponse so the caller can treat it uniformly.
      // CEX orders don't have an on-chain tx hash, so we fabricate a minimal one.
      return {
        hash: `binance-${orderId}`,
        wait: async () => {
          return { status: 1 } as any;
        },
      } as unknown as ethers.TransactionResponse;
    } catch (err: any) {
      this.logger.error(`Binance swap failed for ${symbol}: ${err.message}`);
      throw err;
    }
  }

  /**
   * approve is not applicable to centralized exchanges.
   */
  async approve(_token: string, _amount: bigint): Promise<ethers.TransactionResponse | null> {
    this.logger.debug('approve() is a no-op on Binance (CEX)');
    return null;
  }

  /**
   * allowance is not applicable to centralized exchanges.
   */
  async allowance(_token: string): Promise<bigint> {
    this.logger.debug('allowance() is a no-op on Binance (CEX)');
    return 0n;
  }

  // ---------------------------------------------------------------------------
  // CEX-specific methods
  // ---------------------------------------------------------------------------

  async getOrderBook(pair: string, depth: number = 20): Promise<OrderBookSnapshot> {
    try {
      const symbol = this.normalizePair(pair);
      this.logger.debug(`Fetching Binance order book for ${symbol} (depth: ${depth})`);

      const response = await this.client.get('/api/v3/depth', {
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
      this.logger.error(`Failed to fetch Binance order book: ${err.message}`);
      throw err;
    }
  }

  async getBalance(asset?: string): Promise<Record<string, CexBalance>> {
    try {
      this.logger.debug('Fetching Binance account balances');

      const timestamp = Date.now();
      const queryString = `timestamp=${timestamp}`;
      const signature = this.sign(queryString);

      const response = await this.client.get(
        `/api/v3/account?${queryString}&signature=${signature}`,
      );

      const result: Record<string, CexBalance> = {};
      for (const b of response.data.balances as { asset: string; free: string; locked: string }[]) {
        const free = parseFloat(b.free);
        const used = parseFloat(b.locked);
        const total = free + used;

        if (asset && b.asset !== asset.toUpperCase()) continue;
        if (total === 0 && !asset) continue; // skip zero balances unless explicitly requested

        result[b.asset] = { free, used, total };
      }

      this.logger.debug(`Binance balances fetched: ${Object.keys(result).length} assets`);
      return result;
    } catch (err: any) {
      this.logger.error(`Failed to fetch Binance balances: ${err.message}`);
      throw err;
    }
  }

  async cancelOrder(orderId: string): Promise<void> {
    try {
      this.logger.info(`Cancelling Binance order: ${orderId}`);

      // orderId format expected: "SYMBOL:orderId" or just numeric id
      // For simplicity we require the symbol to be prepended.
      const [symbol, binanceOrderId] = orderId.includes(':')
        ? orderId.split(':')
        : ['', orderId];

      if (!symbol) {
        throw new Error('cancelOrder requires orderId in "SYMBOL:orderId" format (e.g. "BTCUSDT:12345")');
      }

      const timestamp = Date.now();
      const params: Record<string, string> = {
        symbol: symbol.toUpperCase(),
        orderId: binanceOrderId,
        timestamp: timestamp.toString(),
      };

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      await this.client.delete(`/api/v3/order?${queryString}&signature=${signature}`);
      this.logger.info(`Binance order cancelled: ${orderId}`);
    } catch (err: any) {
      this.logger.error(`Failed to cancel Binance order ${orderId}: ${err.message}`);
      throw err;
    }
  }

  supportsShort(): boolean {
    return true;
  }

  supportsLimitOrders(): boolean {
    return true;
  }

  // ---------------------------------------------------------------------------
  // IUnifiedExchangeAdapter methods
  // ---------------------------------------------------------------------------

  supportedOrderTypes(): ('MARKET' | 'LIMIT')[] {
    return ['MARKET', 'LIMIT'];
  }

  /**
   * Place an order via the unified interface.
   * Supports BUY/SELL, MARKET/LIMIT order types.
   */
  async placeOrder(request: PlaceOrderRequest): Promise<ExchangeOrder> {
    const symbol = this.normalizePair(request.pair);

    try {
      this.logger.info(
        `Placing Binance ${request.type} ${request.side} order: ${request.amount} on ${symbol}`,
      );

      const timestamp = Date.now();

      const params: Record<string, string> = {
        symbol,
        side: request.side,
        type: request.type,
        timestamp: timestamp.toString(),
      };

      if (request.type === 'MARKET') {
        // For market orders, use quantity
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
        `/api/v3/order?${queryString}&signature=${signature}`,
      );

      const data = response.data;
      const orderId = data.orderId?.toString() ?? `local-${timestamp}`;

      this.logger.info(`Binance order placed: orderId=${orderId}, symbol=${symbol}`);

      return this.mapBinanceOrder(data, symbol, `local-${timestamp}`);
    } catch (err: any) {
      this.logger.error(`Binance placeOrder failed for ${symbol}: ${err.message}`);
      throw err;
    }
  }

  /**
   * Query order status from Binance.
   * Expects orderId in "SYMBOL:orderId" format (e.g. "BTCUSDT:12345").
   */
  async getOrderStatus(orderId: string): Promise<ExchangeOrder> {
    const [symbol, binanceOrderId] = orderId.includes(':')
      ? orderId.split(':')
      : ['', orderId];

    if (!symbol) {
      throw new Error(
        'getOrderStatus requires orderId in "SYMBOL:orderId" format (e.g. "BTCUSDT:12345")',
      );
    }

    try {
      this.logger.debug(`Fetching Binance order status: ${orderId}`);

      const timestamp = Date.now();
      const params: Record<string, string> = {
        symbol: symbol.toUpperCase(),
        orderId: binanceOrderId,
        timestamp: timestamp.toString(),
      };

      const queryString = new URLSearchParams(params).toString();
      const signature = this.sign(queryString);

      const response = await this.client.get(
        `/api/v3/order?${queryString}&signature=${signature}`,
      );

      return this.mapBinanceOrder(response.data, symbol, orderId);
    } catch (err: any) {
      this.logger.error(`Failed to get Binance order status for ${orderId}: ${err.message}`);
      throw err;
    }
  }

  /**
   * Unified getBalances: returns a Map of asset -> { free, locked }.
   */
  async getBalances(): Promise<Map<string, { free: number; locked: number }>> {
    try {
      this.logger.debug('Fetching Binance balances (unified)');

      const timestamp = Date.now();
      const queryString = `timestamp=${timestamp}`;
      const signature = this.sign(queryString);

      const response = await this.client.get(
        `/api/v3/account?${queryString}&signature=${signature}`,
      );

      const result = new Map<string, { free: number; locked: number }>();
      for (const b of response.data.balances as { asset: string; free: string; locked: string }[]) {
        const free = parseFloat(b.free);
        const locked = parseFloat(b.locked);
        if (free === 0 && locked === 0) continue;
        result.set(b.asset, { free, locked });
      }

      this.logger.debug(`Binance balances fetched (unified): ${result.size} assets`);
      return result;
    } catch (err: any) {
      this.logger.error(`Failed to fetch Binance balances (unified): ${err.message}`);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Map a raw Binance order response to our ExchangeOrder interface.
   */
  private mapBinanceOrder(
    data: any,
    symbol: string,
    fallbackId: string,
  ): ExchangeOrder {
    const binanceOrderId = data.orderId?.toString() ?? fallbackId;
    const status = this.mapBinanceStatus(data.status);

    // Compute filled price from cummulativeQuoteQty / executedQty
    const executedQty = parseFloat(data.executedQty ?? '0');
    const cummQuoteQty = parseFloat(data.cummulativeQuoteQty ?? '0');
    const filledPrice = executedQty > 0 ? cummQuoteQty / executedQty : 0;

    return {
      id: `${symbol.toUpperCase()}:${binanceOrderId}`,
      exchange: 'binance',
      pair: symbol.toUpperCase(),
      side: data.side ?? 'BUY',
      type: data.type === 'LIMIT' ? 'LIMIT' : 'MARKET',
      status,
      price: parseFloat(data.price ?? '0'),
      amount: parseFloat(data.origQty ?? '0'),
      filledAmount: executedQty,
      filledPrice,
      fee: 0, // Binance fills array has per-fill fees; not in order response
      feeAsset: '',
      externalId: binanceOrderId,
      createdAt: data.time ?? data.transactTime ?? Date.now(),
      updatedAt: data.updateTime ?? data.transactTime ?? Date.now(),
    };
  }

  /**
   * Map Binance order status strings to our unified status.
   */
  private mapBinanceStatus(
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
      case 'PENDING_CANCEL':
        return 'submitted';
      default:
        return 'pending';
    }
  }
}
