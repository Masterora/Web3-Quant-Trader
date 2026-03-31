import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OrderStateMachine, TERMINAL_STATES, VALID_TRANSITIONS } from '../engine/order-state-machine';
import type { OrderStatus } from '../engine/order-state-machine';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';
import type { ExchangeOrder } from '../exchanges/interfaces';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

function makeOrder(overrides: Partial<ExchangeOrder> = {}): ExchangeOrder {
  return {
    id: 'order-1',
    exchange: 'binance',
    pair: 'BTC/USDT',
    side: 'BUY',
    type: 'LIMIT',
    status: 'pending',
    price: 65000,
    amount: 1,
    filledAmount: 0,
    filledPrice: 0,
    fee: 0,
    feeAsset: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('OrderStateMachine', () => {
  let bus: EventBus;
  let sm: OrderStateMachine;

  beforeEach(() => {
    bus = new EventBus();
    sm = new OrderStateMachine(bus);
  });

  // -------------------------------------------------------------------------
  // Valid transitions
  // -------------------------------------------------------------------------

  describe('valid transitions from pending', () => {
    it('pending -> submitted', () => {
      expect(sm.transition('o1', 'pending', 'submitted')).toBe(true);
    });

    it('pending -> failed', () => {
      expect(sm.transition('o1', 'pending', 'failed')).toBe(true);
    });

    it('pending -> cancelled', () => {
      expect(sm.transition('o1', 'pending', 'cancelled')).toBe(true);
    });
  });

  describe('valid transitions from submitted', () => {
    it('submitted -> partial', () => {
      expect(sm.transition('o1', 'submitted', 'partial')).toBe(true);
    });

    it('submitted -> filled', () => {
      expect(sm.transition('o1', 'submitted', 'filled')).toBe(true);
    });

    it('submitted -> failed', () => {
      expect(sm.transition('o1', 'submitted', 'failed')).toBe(true);
    });

    it('submitted -> expired', () => {
      expect(sm.transition('o1', 'submitted', 'expired')).toBe(true);
    });

    it('submitted -> cancelled', () => {
      expect(sm.transition('o1', 'submitted', 'cancelled')).toBe(true);
    });
  });

  describe('valid transitions from partial', () => {
    it('partial -> filled', () => {
      expect(sm.transition('o1', 'partial', 'filled')).toBe(true);
    });

    it('partial -> failed', () => {
      expect(sm.transition('o1', 'partial', 'failed')).toBe(true);
    });

    it('partial -> expired', () => {
      expect(sm.transition('o1', 'partial', 'expired')).toBe(true);
    });

    it('partial -> cancelled', () => {
      expect(sm.transition('o1', 'partial', 'cancelled')).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Invalid transitions
  // -------------------------------------------------------------------------

  describe('invalid transitions from terminal states', () => {
    const terminalStates: OrderStatus[] = ['filled', 'failed', 'expired', 'cancelled'];

    for (const terminal of terminalStates) {
      it(`${terminal} -> submitted throws`, () => {
        expect(() => sm.transition('o1', terminal, 'submitted')).toThrow(
          `${terminal} is a terminal state`
        );
      });

      it(`${terminal} -> pending throws`, () => {
        expect(() => sm.transition('o1', terminal, 'pending')).toThrow(
          `${terminal} is a terminal state`
        );
      });
    }
  });

  describe('invalid non-terminal transitions', () => {
    it('pending -> partial throws (must go through submitted)', () => {
      expect(() => sm.transition('o1', 'pending', 'partial')).toThrow(
        'Invalid order transition: pending -> partial'
      );
    });

    it('pending -> filled throws', () => {
      expect(() => sm.transition('o1', 'pending', 'filled')).toThrow(
        'Invalid order transition: pending -> filled'
      );
    });

    it('pending -> expired throws', () => {
      expect(() => sm.transition('o1', 'pending', 'expired')).toThrow(
        'Invalid order transition: pending -> expired'
      );
    });
  });

  // -------------------------------------------------------------------------
  // Same-state transition (no-op)
  // -------------------------------------------------------------------------

  it('same state returns false (no-op)', () => {
    expect(sm.transition('o1', 'pending', 'pending')).toBe(false);
    expect(sm.transition('o1', 'submitted', 'submitted')).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Event emissions
  // -------------------------------------------------------------------------

  describe('event emissions', () => {
    it('emits ORDER_SUBMITTED on pending -> submitted', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_SUBMITTED, handler);

      const order = makeOrder();
      sm.transition('o1', 'pending', 'submitted', order);

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'o1',
          pair: 'BTC/USDT',
          status: 'submitted',
        })
      );
    });

    it('emits ORDER_FILLED on submitted -> filled', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_FILLED, handler);

      sm.transition('o1', 'submitted', 'filled', makeOrder({ status: 'submitted' }));

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'o1', status: 'filled' })
      );
    });

    it('emits ORDER_FAILED on pending -> failed', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_FAILED, handler);

      sm.transition('o1', 'pending', 'failed', makeOrder());

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'o1', status: 'failed' })
      );
    });

    it('emits ORDER_CANCELLED on submitted -> cancelled', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_CANCELLED, handler);

      sm.transition('o1', 'submitted', 'cancelled', makeOrder({ status: 'submitted' }));

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'o1', status: 'cancelled' })
      );
    });

    it('emits ORDER_EXPIRED on submitted -> expired', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_EXPIRED, handler);

      sm.transition('o1', 'submitted', 'expired', makeOrder({ status: 'submitted' }));

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'o1', status: 'expired' })
      );
    });

    it('does not emit on same-state no-op', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_SUBMITTED, handler);

      sm.transition('o1', 'submitted', 'submitted');

      expect(handler).not.toHaveBeenCalled();
    });

    it('does not emit on invalid transition (throws instead)', () => {
      const handler = vi.fn();
      bus.on(Events.ORDER_FILLED, handler);

      expect(() => sm.transition('o1', 'pending', 'filled')).toThrow();
      expect(handler).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // canTransition
  // -------------------------------------------------------------------------

  describe('canTransition', () => {
    it('returns true for valid transitions', () => {
      expect(sm.canTransition('pending', 'submitted')).toBe(true);
      expect(sm.canTransition('submitted', 'filled')).toBe(true);
      expect(sm.canTransition('partial', 'cancelled')).toBe(true);
    });

    it('returns false for invalid transitions', () => {
      expect(sm.canTransition('pending', 'filled')).toBe(false);
      expect(sm.canTransition('pending', 'partial')).toBe(false);
    });

    it('returns false for terminal -> anything', () => {
      expect(sm.canTransition('filled', 'submitted')).toBe(false);
      expect(sm.canTransition('failed', 'pending')).toBe(false);
      expect(sm.canTransition('cancelled', 'submitted')).toBe(false);
      expect(sm.canTransition('expired', 'submitted')).toBe(false);
    });

    it('returns false for same state', () => {
      expect(sm.canTransition('pending', 'pending')).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // isTerminal
  // -------------------------------------------------------------------------

  describe('isTerminal', () => {
    it('terminal states are filled, failed, expired, cancelled', () => {
      expect(sm.isTerminal('filled')).toBe(true);
      expect(sm.isTerminal('failed')).toBe(true);
      expect(sm.isTerminal('expired')).toBe(true);
      expect(sm.isTerminal('cancelled')).toBe(true);
    });

    it('non-terminal states are pending, submitted, partial', () => {
      expect(sm.isTerminal('pending')).toBe(false);
      expect(sm.isTerminal('submitted')).toBe(false);
      expect(sm.isTerminal('partial')).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // TERMINAL_STATES and VALID_TRANSITIONS constants
  // -------------------------------------------------------------------------

  describe('exported constants', () => {
    it('TERMINAL_STATES contains exactly 4 states', () => {
      expect(TERMINAL_STATES.size).toBe(4);
      expect(TERMINAL_STATES.has('filled')).toBe(true);
      expect(TERMINAL_STATES.has('failed')).toBe(true);
      expect(TERMINAL_STATES.has('expired')).toBe(true);
      expect(TERMINAL_STATES.has('cancelled')).toBe(true);
    });

    it('VALID_TRANSITIONS has entries for pending, submitted, partial', () => {
      expect(VALID_TRANSITIONS.has('pending')).toBe(true);
      expect(VALID_TRANSITIONS.has('submitted')).toBe(true);
      expect(VALID_TRANSITIONS.has('partial')).toBe(true);
      expect(VALID_TRANSITIONS.has('filled')).toBe(false);
    });
  });
});
