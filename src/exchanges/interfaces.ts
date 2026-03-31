/**
 * Unified Exchange Adapter Interface (v3.0.0)
 *
 * A single interface that abstracts over DEX, CEX, and Solana exchanges,
 * allowing strategies and the trading engine to work with any exchange
 * through one consistent API.
 */

export interface ExchangeOrder {
  id: string;
  exchange: string;
  pair: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT';
  status: 'pending' | 'submitted' | 'partial' | 'filled' | 'cancelled' | 'failed' | 'expired';
  price: number;
  amount: number;
  filledAmount: number;
  filledPrice: number;
  fee: number;
  feeAsset: string;
  externalId?: string;
  txHash?: string;
  createdAt: number;
  updatedAt: number;
}

export interface OrderBookSnapshot {
  bids: { price: number; amount: number }[];
  asks: { price: number; amount: number }[];
  timestamp: number;
}

export interface PlaceOrderRequest {
  pair: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT';
  amount: number;
  price?: number; // required for LIMIT
}

export interface IUnifiedExchangeAdapter {
  readonly name: string;
  readonly type: 'dex' | 'cex' | 'solana';

  supportedOrderTypes(): ('MARKET' | 'LIMIT')[];
  supportsShort(): boolean;

  getPrice(pair: string): Promise<number>;
  getOrderBook?(pair: string, depth?: number): Promise<OrderBookSnapshot>;

  placeOrder(request: PlaceOrderRequest): Promise<ExchangeOrder>;
  getOrderStatus(orderId: string): Promise<ExchangeOrder>;
  cancelOrder(orderId: string): Promise<void>;

  getBalances(): Promise<Map<string, { free: number; locked: number }>>;
}

export type UnifiedExchangeFactory = (config: Record<string, any>) => IUnifiedExchangeAdapter;
