import { EventBus, EventHandler } from './event-bus';
import {
  Events,
  PriceUpdatePayload,
  CandleClosedPayload,
  SignalPayload,
  TradePayload,
  PositionPayload,
  RiskAlertPayload,
  ErrorPayload,
  OrderEventPayload,
  MempoolTxPayload,
  LiquidationPayload,
  SentimentUpdatePayload,
  ClusterStatePayload,
  VarUpdatePayload,
  StrategySwappedPayload,
} from './events';

/**
 * Map each event to its payload type for compile-time safety.
 */
export interface EventMap {
  [Events.PRICE_UPDATE]: PriceUpdatePayload;
  [Events.CANDLE_CLOSED]: CandleClosedPayload;
  [Events.SIGNAL_GENERATED]: SignalPayload;
  [Events.TRADE_EXECUTED]: TradePayload;
  [Events.TRADE_FAILED]: TradePayload;
  [Events.POSITION_OPENED]: PositionPayload;
  [Events.POSITION_CLOSED]: PositionPayload;
  [Events.POSITION_UPDATED]: PositionPayload;
  [Events.RISK_ALERT]: RiskAlertPayload;
  [Events.SNAPSHOT_CREATED]: { timestamp: number; totalValue: number };
  [Events.ORDER_CREATED]: OrderEventPayload;
  [Events.ORDER_SUBMITTED]: OrderEventPayload;
  [Events.ORDER_FILLED]: OrderEventPayload;
  [Events.ORDER_FAILED]: OrderEventPayload;
  [Events.ORDER_CANCELLED]: OrderEventPayload;
  [Events.ORDER_EXPIRED]: OrderEventPayload;
  [Events.ENGINE_STARTED]: { timestamp: number };
  [Events.ENGINE_STOPPED]: { timestamp: number; reason?: string };
  [Events.ERROR]: ErrorPayload;
  [Events.MEMPOOL_TX]: MempoolTxPayload;
  [Events.LIQUIDATION_DETECTED]: LiquidationPayload;
  [Events.SENTIMENT_UPDATE]: SentimentUpdatePayload;
  [Events.CLUSTER_STATE_CHANGE]: ClusterStatePayload;
  [Events.VAR_UPDATE]: VarUpdatePayload;
  [Events.STRATEGY_SWAPPED]: StrategySwappedPayload;
}

/**
 * Type-safe wrapper around EventBus.
 * Ensures event names map to correct payload types at compile time.
 */
export class TypedEventBus {
  constructor(private bus: EventBus) {}

  on<K extends keyof EventMap & string>(event: K, handler: EventHandler<EventMap[K]>): () => void {
    return this.bus.on(event, handler);
  }

  async emit<K extends keyof EventMap & string>(event: K, payload: EventMap[K], traceId?: string): Promise<void> {
    if (traceId) {
      (payload as any).__traceId = traceId;
    }
    return this.bus.emit(event, payload);
  }

  emitSync<K extends keyof EventMap & string>(event: K, payload: EventMap[K], traceId?: string): void {
    if (traceId) {
      (payload as any).__traceId = traceId;
    }
    this.bus.emitSync(event, payload);
  }

  once<K extends keyof EventMap & string>(event: K, handler: EventHandler<EventMap[K]>): () => void {
    return this.bus.once(event, handler);
  }

  removeAll(event?: keyof EventMap & string): void {
    this.bus.removeAll(event);
  }

  listenerCount(event: keyof EventMap & string): number {
    return this.bus.listenerCount(event);
  }

  /** Access the underlying EventBus (for backward compatibility). */
  getInnerBus(): EventBus {
    return this.bus;
  }
}
