import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

describe('EventBus', () => {
  let bus: EventBus;

  beforeEach(() => {
    bus = new EventBus();
  });

  it('calls handler on emit', async () => {
    const handler = vi.fn();
    bus.on(Events.TRADE_EXECUTED, handler);
    await bus.emit(Events.TRADE_EXECUTED, { id: '1', pair: 'ETH/USDC' });
    expect(handler).toHaveBeenCalledWith({ id: '1', pair: 'ETH/USDC' });
  });

  it('calls handler on emitSync', () => {
    const handler = vi.fn();
    bus.on(Events.PRICE_UPDATE, handler);
    bus.emitSync(Events.PRICE_UPDATE, { pair: 'ETH/USDC', price: 2000, timestamp: 1 });
    expect(handler).toHaveBeenCalledOnce();
  });

  it('supports multiple handlers', async () => {
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.on(Events.SIGNAL_GENERATED, h1);
    bus.on(Events.SIGNAL_GENERATED, h2);
    await bus.emit(Events.SIGNAL_GENERATED, { signal: 'BUY' });
    expect(h1).toHaveBeenCalledOnce();
    expect(h2).toHaveBeenCalledOnce();
  });

  it('off() removes a handler', async () => {
    const handler = vi.fn();
    bus.on(Events.TRADE_EXECUTED, handler);
    bus.off(Events.TRADE_EXECUTED, handler);
    await bus.emit(Events.TRADE_EXECUTED, { id: '1' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('on() returns unsubscribe function', async () => {
    const handler = vi.fn();
    const unsub = bus.on(Events.TRADE_EXECUTED, handler);
    unsub();
    await bus.emit(Events.TRADE_EXECUTED, { id: '1' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('once() fires only once', async () => {
    const handler = vi.fn();
    bus.once(Events.ENGINE_STARTED, handler);
    await bus.emit(Events.ENGINE_STARTED, { mode: 'paper' });
    await bus.emit(Events.ENGINE_STARTED, { mode: 'paper' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('removeAll() clears specific event handlers', async () => {
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.on(Events.TRADE_EXECUTED, h1);
    bus.on(Events.RISK_ALERT, h2);
    bus.removeAll(Events.TRADE_EXECUTED);
    await bus.emit(Events.TRADE_EXECUTED, {});
    await bus.emit(Events.RISK_ALERT, {});
    expect(h1).not.toHaveBeenCalled();
    expect(h2).toHaveBeenCalledOnce();
  });

  it('removeAll() without args clears everything', async () => {
    const handler = vi.fn();
    bus.on(Events.TRADE_EXECUTED, handler);
    bus.on(Events.RISK_ALERT, handler);
    bus.removeAll();
    await bus.emit(Events.TRADE_EXECUTED, {});
    await bus.emit(Events.RISK_ALERT, {});
    expect(handler).not.toHaveBeenCalled();
  });

  it('listenerCount() returns count', () => {
    expect(bus.listenerCount(Events.TRADE_EXECUTED)).toBe(0);
    bus.on(Events.TRADE_EXECUTED, vi.fn());
    bus.on(Events.TRADE_EXECUTED, vi.fn());
    expect(bus.listenerCount(Events.TRADE_EXECUTED)).toBe(2);
  });

  it('handles async handler errors without crashing', async () => {
    const goodHandler = vi.fn();
    bus.on(Events.TRADE_EXECUTED, async () => { throw new Error('oops'); });
    bus.on(Events.TRADE_EXECUTED, goodHandler);
    await bus.emit(Events.TRADE_EXECUTED, {});
    expect(goodHandler).toHaveBeenCalledOnce();
  });

  it('handles sync handler errors in emitSync without crashing', () => {
    const goodHandler = vi.fn();
    bus.on(Events.PRICE_UPDATE, () => { throw new Error('boom'); });
    bus.on(Events.PRICE_UPDATE, goodHandler);
    bus.emitSync(Events.PRICE_UPDATE, {});
    expect(goodHandler).toHaveBeenCalledOnce();
  });
});
