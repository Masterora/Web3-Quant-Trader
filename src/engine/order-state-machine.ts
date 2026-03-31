import { getLogger } from '../utils/logger';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';
import type { OrderEventPayload } from '../core/events';
import type { ExchangeOrder } from '../exchanges/interfaces';

/**
 * Order status type — mirrors ExchangeOrder.status.
 */
export type OrderStatus = ExchangeOrder['status'];

/**
 * Terminal states — once an order reaches one of these, no further transitions are allowed.
 */
export const TERMINAL_STATES: ReadonlySet<OrderStatus> = new Set([
  'filled',
  'failed',
  'expired',
  'cancelled',
]);

/**
 * Map of valid transitions: from-state → set of allowed to-states.
 */
export const VALID_TRANSITIONS: ReadonlyMap<OrderStatus, ReadonlySet<OrderStatus>> = new Map([
  ['pending',   new Set<OrderStatus>(['submitted', 'failed', 'cancelled'])],
  ['submitted', new Set<OrderStatus>(['partial', 'filled', 'failed', 'expired', 'cancelled'])],
  ['partial',   new Set<OrderStatus>(['filled', 'failed', 'expired', 'cancelled'])],
  // Terminal states have no outgoing transitions
]);

/**
 * Maps an OrderStatus to the corresponding Events enum value for emission.
 */
const STATUS_TO_EVENT: Partial<Record<OrderStatus, Events>> = {
  pending:   Events.ORDER_CREATED,
  submitted: Events.ORDER_SUBMITTED,
  filled:    Events.ORDER_FILLED,
  failed:    Events.ORDER_FAILED,
  cancelled: Events.ORDER_CANCELLED,
  expired:   Events.ORDER_EXPIRED,
};

/**
 * Finite State Machine for order lifecycle management.
 *
 * Validates transitions between order statuses and emits events
 * through the EventBus when transitions occur.
 */
export class OrderStateMachine {
  private eventBus: EventBus;
  private logger = getLogger();

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;
  }

  /**
   * Validate and apply a status transition for an order.
   *
   * @param orderId - The order ID (for logging/events)
   * @param from - Current status
   * @param to - Target status
   * @param order - Optional full order object for richer event payloads
   * @returns true if the transition was valid and applied
   * @throws Error if the transition is invalid
   */
  transition(orderId: string, from: OrderStatus, to: OrderStatus, order?: ExchangeOrder): boolean {
    // Same state — no-op
    if (from === to) {
      return false;
    }

    // Terminal state — cannot transition out
    if (TERMINAL_STATES.has(from)) {
      const msg = `Invalid order transition: ${from} is a terminal state (order ${orderId})`;
      this.logger.error(msg);
      throw new Error(msg);
    }

    // Check valid transitions
    const allowed = VALID_TRANSITIONS.get(from);
    if (!allowed || !allowed.has(to)) {
      const msg = `Invalid order transition: ${from} -> ${to} (order ${orderId})`;
      this.logger.error(msg);
      throw new Error(msg);
    }

    this.logger.info(`Order ${orderId}: ${from} -> ${to}`);

    // Emit the event for the target state
    const event = STATUS_TO_EVENT[to];
    if (event) {
      const payload: OrderEventPayload = {
        orderId,
        pair: order?.pair ?? '',
        side: order?.side ?? 'BUY',
        type: order?.type ?? 'MARKET',
        status: to,
        price: order?.price ?? 0,
        amount: order?.amount ?? 0,
        filledAmount: order?.filledAmount ?? 0,
        timestamp: Date.now(),
      };
      this.eventBus.emitSync(event, payload);
    }

    return true;
  }

  /**
   * Check whether a transition is valid without applying it.
   */
  canTransition(from: OrderStatus, to: OrderStatus): boolean {
    if (from === to) return false;
    if (TERMINAL_STATES.has(from)) return false;
    const allowed = VALID_TRANSITIONS.get(from);
    return !!allowed && allowed.has(to);
  }

  /**
   * Check whether a status is terminal (no further transitions possible).
   */
  isTerminal(status: OrderStatus): boolean {
    return TERMINAL_STATES.has(status);
  }
}
