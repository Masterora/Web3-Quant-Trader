/**
 * Shared WebSocket event types for backend + frontend communication.
 * These types define the discriminated union of all messages sent over WebSocket.
 */

import type { TradeSignal } from '../utils/types';

// ---- WebSocket Event Type Discriminator ----

export type WsEventType =
  | 'price'
  | 'signal'
  | 'trade'
  | 'position'
  | 'risk_alert'
  | 'order'
  | 'snapshot'
  | 'notification'
  | 'full';

// ---- Individual Event Interfaces ----

export interface WsPriceEvent {
  type: 'price';
  pair: string;
  price: number;
  timestamp: number;
}

export interface WsSignalEvent {
  type: 'signal';
  signal: TradeSignal;
}

export interface WsTradeEvent {
  type: 'trade';
  trade: {
    id: string;
    pair: string;
    side: 'BUY' | 'SELL';
    price: number;
    amount: number;
    valueUSD: number;
    strategy: string;
    txHash?: string;
  };
}

export interface WsPositionEvent {
  type: 'position';
  action: 'opened' | 'closed' | 'updated';
  position: {
    id: string;
    pair: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    currentPrice: number;
    amount: number;
    pnlPercent: number;
    reason?: string;
  };
}

export interface WsRiskAlertEvent {
  type: 'risk_alert';
  level: string;
  message: string;
  timestamp: number;
}

export interface WsOrderEvent {
  type: 'order';
  orderId: string;
  status: string;
  details: {
    pair: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT';
    price: number;
    amount: number;
    filledAmount: number;
    timestamp: number;
  };
}

export interface WsSnapshotEvent {
  type: 'snapshot';
  snapshot: any;
}

export interface WsNotificationEvent {
  type: 'notification';
  title: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  timestamp: number;
}

export interface WsFullStateEvent {
  type: 'full';
  data: any;
}

// ---- Discriminated Union ----

export type WsEvent =
  | WsPriceEvent
  | WsSignalEvent
  | WsTradeEvent
  | WsPositionEvent
  | WsRiskAlertEvent
  | WsOrderEvent
  | WsSnapshotEvent
  | WsNotificationEvent
  | WsFullStateEvent;
