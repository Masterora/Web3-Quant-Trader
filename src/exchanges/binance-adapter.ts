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

/**
 * Binance CEX adapter.
 *
 * Uses the Binance REST API v3 via axios.
 * Authenticated endpoints are signed with HMAC-SHA256.
 */
export class BinanceAdapter extends BaseCexAdapter {
  readonly name = 'binance';
  readonly network = 'binance';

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

  // ---------------------------------------------------------------------------
  // IDexAdapter-compatible methods
  // ---------------------------------------------------------------------------

  async getPrice(
    tokenA: string,
    tokenB: string,
    _decimalsA: number,
    _decimalsB: number,
  ): Promise<number> {
    const symbol = this.toSymbol(tokenA, tokenB);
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

  async getOrderBook(pair: string): Promise<OrderBookSnapshot> {
    try {
      const symbol = pair.includes('/') ? pair.replace('/', '') : pair;
      this.logger.debug(`Fetching Binance order book for ${symbol}`);

      const response = await this.client.get('/api/v3/depth', {
        params: { symbol: symbol.toUpperCase(), limit: 20 },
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
}
