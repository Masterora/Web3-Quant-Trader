/**
 * Event type definitions for the trading system.
 */
export enum Events {
  // Price & Data
  PRICE_UPDATE      = 'price:update',
  CANDLE_CLOSED     = 'candle:closed',

  // Strategy Signals
  SIGNAL_GENERATED  = 'signal:generated',

  // Trade Lifecycle
  TRADE_EXECUTED    = 'trade:executed',
  TRADE_FAILED      = 'trade:failed',

  // Position Lifecycle
  POSITION_OPENED   = 'position:opened',
  POSITION_CLOSED   = 'position:closed',
  POSITION_UPDATED  = 'position:updated',

  // Risk
  RISK_ALERT        = 'risk:alert',

  // Portfolio
  SNAPSHOT_CREATED  = 'snapshot:created',

  // Order Lifecycle
  ORDER_CREATED     = 'order:created',
  ORDER_SUBMITTED   = 'order:submitted',
  ORDER_FILLED      = 'order:filled',
  ORDER_FAILED      = 'order:failed',
  ORDER_CANCELLED   = 'order:cancelled',
  ORDER_EXPIRED     = 'order:expired',

  // Engine Lifecycle
  ENGINE_STARTED    = 'engine:started',
  ENGINE_STOPPED    = 'engine:stopped',

  // System
  ERROR             = 'system:error',
}

// ---- Event Payload Types ----

export interface PriceUpdatePayload {
  pair: string;
  price: number;
  timestamp: number;
}

export interface CandleClosedPayload {
  pair: string;
  interval: string;
  candle: { timestamp: number; open: number; high: number; low: number; close: number; volume: number };
}

export interface SignalPayload {
  pair: string;
  signal: 'BUY' | 'SELL' | 'HOLD';
  strength: number;
  strategy: string;
  price: number;
  reason: string;
}

export interface TradePayload {
  id: string;
  pair: string;
  side: 'BUY' | 'SELL';
  price: number;
  amount: number;
  valueUSD: number;
  strategy: string;
  txHash?: string;
}

export interface PositionPayload {
  id: string;
  pair: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  amount: number;
  pnlPercent: number;
  reason?: string;
}

export interface RiskAlertPayload {
  type: 'stop_loss' | 'take_profit' | 'trailing_stop' | 'drawdown' | 'daily_loss' | 'circuit_breaker';
  pair?: string;
  message: string;
}

export interface ErrorPayload {
  source: string;
  message: string;
  error?: Error;
}

export interface OrderEventPayload {
  orderId: string;
  pair: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT';
  status: string;
  price: number;
  amount: number;
  filledAmount: number;
  timestamp: number;
}
