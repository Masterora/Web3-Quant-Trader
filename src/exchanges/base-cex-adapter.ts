import { ethers } from 'ethers';
import { DexQuote } from '../utils/types';

export interface CexCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
  testnet?: boolean;
}

export interface OrderBookEntry {
  price: number;
  amount: number;
}

export interface OrderBookSnapshot {
  bids: OrderBookEntry[];
  asks: OrderBookEntry[];
  timestamp: number;
}

export interface CexBalance {
  free: number;
  used: number;
  total: number;
}

export abstract class BaseCexAdapter {
  readonly type = 'cex' as const;
  abstract readonly name: string;
  abstract readonly network: string;

  protected credentials: CexCredentials;

  constructor(credentials: CexCredentials) {
    this.credentials = credentials;
  }

  abstract getPrice(tokenA: string, tokenB: string, decimalsA: number, decimalsB: number): Promise<number>;
  abstract getQuote(tokenIn: string, tokenOut: string, amountIn: bigint, decimalsIn: number, decimalsOut: number): Promise<DexQuote>;
  abstract swap(tokenIn: string, tokenOut: string, amountIn: bigint, minAmountOut: bigint, deadline?: number): Promise<ethers.TransactionResponse>;
  abstract approve(token: string, amount: bigint): Promise<ethers.TransactionResponse | null>;
  abstract allowance(token: string): Promise<bigint>;

  // CEX-specific
  abstract getOrderBook(pair: string): Promise<OrderBookSnapshot>;
  abstract getBalance(asset?: string): Promise<Record<string, CexBalance>>;
  abstract cancelOrder(orderId: string): Promise<void>;
  abstract supportsShort(): boolean;
  abstract supportsLimitOrders(): boolean;
}
