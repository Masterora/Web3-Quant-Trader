import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';
import type { TradePayload, SignalPayload, RiskAlertPayload, OrderEventPayload, PositionPayload } from '../core/events';
import { WsNotificationChannel } from '../web/notification-channel-ws';
import type { NotificationMessage } from '../notifications/notification-interface';
import type { WsEvent } from '../shared/types';

// Mock logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// ---- Helper: create a mock WebSocket client ----

function createMockWs(readyState: number = 1 /* OPEN */) {
  return {
    readyState,
    send: vi.fn(),
    close: vi.fn(),
    OPEN: 1,
  };
}

// ---- Helper: simulate Dashboard's broadcastEvent + EventBus wiring ----

/**
 * Creates a minimal harness that replicates the Dashboard's EventBus -> WS wiring
 * without requiring the full Express/HTTP/WS server infrastructure.
 */
function createEventWsHarness() {
  const eventBus = new EventBus();
  const wsClients = new Set<any>();
  const sentMessages: WsEvent[] = [];

  function broadcastEvent(event: WsEvent): void {
    const data = JSON.stringify(event);
    for (const ws of wsClients) {
      try {
        if (ws.readyState === 1) {
          ws.send(data);
          sentMessages.push(event);
        }
      } catch {
        wsClients.delete(ws);
      }
    }
  }

  // Wire events the same way Dashboard.start() does
  eventBus.on(Events.TRADE_EXECUTED, (payload: TradePayload) => {
    broadcastEvent({
      type: 'trade',
      trade: {
        id: payload.id,
        pair: payload.pair,
        side: payload.side,
        price: payload.price,
        amount: payload.amount,
        valueUSD: payload.valueUSD,
        strategy: payload.strategy,
        txHash: payload.txHash,
      },
    });
  });

  eventBus.on(Events.SIGNAL_GENERATED, (payload: SignalPayload) => {
    broadcastEvent({
      type: 'signal',
      signal: {
        signal: payload.signal,
        strength: payload.strength,
        strategy: payload.strategy,
        pair: payload.pair,
        price: payload.price,
        timestamp: Date.now(),
        reason: payload.reason,
      },
    });
  });

  eventBus.on(Events.RISK_ALERT, (payload: RiskAlertPayload) => {
    broadcastEvent({
      type: 'risk_alert',
      level: payload.type,
      message: payload.message,
      timestamp: Date.now(),
    });
  });

  const orderEvents = [
    Events.ORDER_CREATED,
    Events.ORDER_SUBMITTED,
    Events.ORDER_FILLED,
    Events.ORDER_FAILED,
    Events.ORDER_CANCELLED,
    Events.ORDER_EXPIRED,
  ];

  for (const orderEvent of orderEvents) {
    eventBus.on(orderEvent, (payload: OrderEventPayload) => {
      broadcastEvent({
        type: 'order',
        orderId: payload.orderId,
        status: payload.status,
        details: {
          pair: payload.pair,
          side: payload.side,
          type: payload.type,
          price: payload.price,
          amount: payload.amount,
          filledAmount: payload.filledAmount,
          timestamp: payload.timestamp,
        },
      });
    });
  }

  eventBus.on(Events.POSITION_OPENED, (payload: PositionPayload) => {
    broadcastEvent({
      type: 'position',
      action: 'opened',
      position: {
        id: payload.id,
        pair: payload.pair,
        side: payload.side,
        entryPrice: payload.entryPrice,
        currentPrice: payload.currentPrice,
        amount: payload.amount,
        pnlPercent: payload.pnlPercent,
        reason: payload.reason,
      },
    });
  });

  eventBus.on(Events.POSITION_CLOSED, (payload: PositionPayload) => {
    broadcastEvent({
      type: 'position',
      action: 'closed',
      position: {
        id: payload.id,
        pair: payload.pair,
        side: payload.side,
        entryPrice: payload.entryPrice,
        currentPrice: payload.currentPrice,
        amount: payload.amount,
        pnlPercent: payload.pnlPercent,
        reason: payload.reason,
      },
    });
  });

  eventBus.on(Events.POSITION_UPDATED, (payload: PositionPayload) => {
    broadcastEvent({
      type: 'position',
      action: 'updated',
      position: {
        id: payload.id,
        pair: payload.pair,
        side: payload.side,
        entryPrice: payload.entryPrice,
        currentPrice: payload.currentPrice,
        amount: payload.amount,
        pnlPercent: payload.pnlPercent,
        reason: payload.reason,
      },
    });
  });

  return { eventBus, wsClients, sentMessages, broadcastEvent };
}

// ---- EventBus → WS Message Mapping Tests ----

describe('EventBus to WS Event Mapping', () => {
  let harness: ReturnType<typeof createEventWsHarness>;
  let mockWs: ReturnType<typeof createMockWs>;

  beforeEach(() => {
    harness = createEventWsHarness();
    mockWs = createMockWs();
    harness.wsClients.add(mockWs as any);
  });

  it('maps TRADE_EXECUTED to WsTradeEvent', async () => {
    const payload: TradePayload = {
      id: 't1',
      pair: 'WETH/USDC',
      side: 'BUY',
      price: 2000,
      amount: 1.5,
      valueUSD: 3000,
      strategy: 'momentum',
      txHash: '0xabc',
    };

    await harness.eventBus.emit(Events.TRADE_EXECUTED, payload);

    expect(mockWs.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('trade');
    expect(sent.trade.id).toBe('t1');
    expect(sent.trade.pair).toBe('WETH/USDC');
    expect(sent.trade.side).toBe('BUY');
    expect(sent.trade.price).toBe(2000);
    expect(sent.trade.amount).toBe(1.5);
    expect(sent.trade.valueUSD).toBe(3000);
    expect(sent.trade.strategy).toBe('momentum');
    expect(sent.trade.txHash).toBe('0xabc');
  });

  it('maps SIGNAL_GENERATED to WsSignalEvent', async () => {
    const payload: SignalPayload = {
      pair: 'WETH/USDC',
      signal: 'BUY',
      strength: 0.85,
      strategy: 'mean_reversion',
      price: 1950,
      reason: 'Price below lower band',
    };

    await harness.eventBus.emit(Events.SIGNAL_GENERATED, payload);

    expect(mockWs.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('signal');
    expect(sent.signal.signal).toBe('BUY');
    expect(sent.signal.strength).toBe(0.85);
    expect(sent.signal.strategy).toBe('mean_reversion');
    expect(sent.signal.pair).toBe('WETH/USDC');
    expect(sent.signal.price).toBe(1950);
    expect(sent.signal.reason).toBe('Price below lower band');
    expect(sent.signal.timestamp).toBeTypeOf('number');
  });

  it('maps RISK_ALERT to WsRiskAlertEvent', async () => {
    const payload: RiskAlertPayload = {
      type: 'stop_loss',
      pair: 'WETH/USDC',
      message: 'Stop loss triggered at $1800',
    };

    await harness.eventBus.emit(Events.RISK_ALERT, payload);

    expect(mockWs.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('risk_alert');
    expect(sent.level).toBe('stop_loss');
    expect(sent.message).toBe('Stop loss triggered at $1800');
    expect(sent.timestamp).toBeTypeOf('number');
  });

  it('maps ORDER_CREATED to WsOrderEvent', async () => {
    const payload: OrderEventPayload = {
      orderId: 'ord-1',
      pair: 'WETH/USDC',
      side: 'BUY',
      type: 'LIMIT',
      status: 'created',
      price: 1900,
      amount: 2,
      filledAmount: 0,
      timestamp: 1700000000000,
    };

    await harness.eventBus.emit(Events.ORDER_CREATED, payload);

    expect(mockWs.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('order');
    expect(sent.orderId).toBe('ord-1');
    expect(sent.status).toBe('created');
    expect(sent.details.pair).toBe('WETH/USDC');
    expect(sent.details.side).toBe('BUY');
    expect(sent.details.type).toBe('LIMIT');
    expect(sent.details.price).toBe(1900);
    expect(sent.details.amount).toBe(2);
    expect(sent.details.filledAmount).toBe(0);
  });

  it('maps ORDER_FILLED to WsOrderEvent with filled status', async () => {
    const payload: OrderEventPayload = {
      orderId: 'ord-2',
      pair: 'WBTC/USDC',
      side: 'SELL',
      type: 'MARKET',
      status: 'filled',
      price: 42000,
      amount: 0.5,
      filledAmount: 0.5,
      timestamp: 1700000001000,
    };

    await harness.eventBus.emit(Events.ORDER_FILLED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('order');
    expect(sent.orderId).toBe('ord-2');
    expect(sent.status).toBe('filled');
    expect(sent.details.filledAmount).toBe(0.5);
  });

  it('maps ORDER_FAILED to WsOrderEvent', async () => {
    const payload: OrderEventPayload = {
      orderId: 'ord-3',
      pair: 'WETH/USDC',
      side: 'BUY',
      type: 'MARKET',
      status: 'failed',
      price: 2000,
      amount: 1,
      filledAmount: 0,
      timestamp: 1700000002000,
    };

    await harness.eventBus.emit(Events.ORDER_FAILED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('order');
    expect(sent.status).toBe('failed');
  });

  it('maps ORDER_CANCELLED to WsOrderEvent', async () => {
    const payload: OrderEventPayload = {
      orderId: 'ord-4',
      pair: 'WETH/USDC',
      side: 'BUY',
      type: 'LIMIT',
      status: 'cancelled',
      price: 1800,
      amount: 3,
      filledAmount: 0,
      timestamp: 1700000003000,
    };

    await harness.eventBus.emit(Events.ORDER_CANCELLED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('order');
    expect(sent.status).toBe('cancelled');
  });

  it('maps ORDER_EXPIRED to WsOrderEvent', async () => {
    const payload: OrderEventPayload = {
      orderId: 'ord-5',
      pair: 'WETH/USDC',
      side: 'SELL',
      type: 'LIMIT',
      status: 'expired',
      price: 2200,
      amount: 1,
      filledAmount: 0,
      timestamp: 1700000004000,
    };

    await harness.eventBus.emit(Events.ORDER_EXPIRED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('order');
    expect(sent.status).toBe('expired');
  });

  it('maps ORDER_SUBMITTED to WsOrderEvent', async () => {
    const payload: OrderEventPayload = {
      orderId: 'ord-6',
      pair: 'WETH/USDC',
      side: 'BUY',
      type: 'MARKET',
      status: 'submitted',
      price: 2000,
      amount: 1,
      filledAmount: 0,
      timestamp: 1700000005000,
    };

    await harness.eventBus.emit(Events.ORDER_SUBMITTED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('order');
    expect(sent.status).toBe('submitted');
  });

  it('maps POSITION_OPENED to WsPositionEvent with action "opened"', async () => {
    const payload: PositionPayload = {
      id: 'pos-1',
      pair: 'WETH/USDC',
      side: 'LONG',
      entryPrice: 2000,
      currentPrice: 2000,
      amount: 1,
      pnlPercent: 0,
    };

    await harness.eventBus.emit(Events.POSITION_OPENED, payload);

    expect(mockWs.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('position');
    expect(sent.action).toBe('opened');
    expect(sent.position.id).toBe('pos-1');
    expect(sent.position.pair).toBe('WETH/USDC');
    expect(sent.position.side).toBe('LONG');
    expect(sent.position.entryPrice).toBe(2000);
  });

  it('maps POSITION_CLOSED to WsPositionEvent with action "closed"', async () => {
    const payload: PositionPayload = {
      id: 'pos-1',
      pair: 'WETH/USDC',
      side: 'LONG',
      entryPrice: 2000,
      currentPrice: 2100,
      amount: 1,
      pnlPercent: 5,
      reason: 'Take profit hit',
    };

    await harness.eventBus.emit(Events.POSITION_CLOSED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('position');
    expect(sent.action).toBe('closed');
    expect(sent.position.pnlPercent).toBe(5);
    expect(sent.position.reason).toBe('Take profit hit');
  });

  it('maps POSITION_UPDATED to WsPositionEvent with action "updated"', async () => {
    const payload: PositionPayload = {
      id: 'pos-1',
      pair: 'WETH/USDC',
      side: 'LONG',
      entryPrice: 2000,
      currentPrice: 2050,
      amount: 1,
      pnlPercent: 2.5,
    };

    await harness.eventBus.emit(Events.POSITION_UPDATED, payload);

    const sent = JSON.parse(mockWs.send.mock.calls[0][0]);
    expect(sent.type).toBe('position');
    expect(sent.action).toBe('updated');
    expect(sent.position.currentPrice).toBe(2050);
  });

  it('broadcasts to multiple connected clients', async () => {
    const ws2 = createMockWs();
    harness.wsClients.add(ws2 as any);

    const payload: TradePayload = {
      id: 't2',
      pair: 'WBTC/USDC',
      side: 'SELL',
      price: 42000,
      amount: 0.1,
      valueUSD: 4200,
      strategy: 'grid',
    };

    await harness.eventBus.emit(Events.TRADE_EXECUTED, payload);

    expect(mockWs.send).toHaveBeenCalledOnce();
    expect(ws2.send).toHaveBeenCalledOnce();

    // Both should receive the same message
    const msg1 = mockWs.send.mock.calls[0][0];
    const msg2 = ws2.send.mock.calls[0][0];
    expect(msg1).toBe(msg2);
  });

  it('does not send to closed WS clients', async () => {
    const closedWs = createMockWs(3 /* CLOSED */);
    harness.wsClients.add(closedWs as any);

    await harness.eventBus.emit(Events.TRADE_EXECUTED, {
      id: 't3', pair: 'WETH/USDC', side: 'BUY',
      price: 2000, amount: 1, valueUSD: 2000, strategy: 'test',
    });

    expect(mockWs.send).toHaveBeenCalledOnce();
    expect(closedWs.send).not.toHaveBeenCalled();
  });

  it('sends nothing when there are no connected clients', async () => {
    harness.wsClients.clear();

    await harness.eventBus.emit(Events.TRADE_EXECUTED, {
      id: 't4', pair: 'WETH/USDC', side: 'BUY',
      price: 2000, amount: 1, valueUSD: 2000, strategy: 'test',
    });

    expect(harness.sentMessages).toHaveLength(0);
  });
});

// ---- WsNotificationChannel Tests ----

describe('WsNotificationChannel', () => {
  let clients: Set<any>;
  let channel: WsNotificationChannel;

  beforeEach(() => {
    clients = new Set();
    channel = new WsNotificationChannel(() => clients as any);
  });

  it('has name "websocket"', () => {
    expect(channel.name).toBe('websocket');
  });

  it('isConfigured() returns true', () => {
    expect(channel.isConfigured()).toBe(true);
  });

  it('sends notification to connected WS clients', async () => {
    const ws = createMockWs();
    clients.add(ws);

    const msg: NotificationMessage = {
      type: 'trade',
      title: 'Trade Executed',
      body: 'Bought 1 WETH at $2000',
      severity: 'info',
    };

    await channel.send(msg);

    expect(ws.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(ws.send.mock.calls[0][0]);
    expect(sent.type).toBe('notification');
    expect(sent.title).toBe('Trade Executed');
    expect(sent.message).toBe('Bought 1 WETH at $2000');
    expect(sent.level).toBe('info');
    expect(sent.timestamp).toBeTypeOf('number');
  });

  it('maps severity "critical" to level "error"', async () => {
    const ws = createMockWs();
    clients.add(ws);

    const msg: NotificationMessage = {
      type: 'alert',
      title: 'Critical Alert',
      body: 'System failure',
      severity: 'critical',
    };

    await channel.send(msg);

    const sent = JSON.parse(ws.send.mock.calls[0][0]);
    expect(sent.level).toBe('error');
  });

  it('maps severity "warning" to level "warning"', async () => {
    const ws = createMockWs();
    clients.add(ws);

    const msg: NotificationMessage = {
      type: 'alert',
      title: 'Warning',
      body: 'High drawdown',
      severity: 'warning',
    };

    await channel.send(msg);

    const sent = JSON.parse(ws.send.mock.calls[0][0]);
    expect(sent.level).toBe('warning');
  });

  it('defaults to level "info" when no severity given', async () => {
    const ws = createMockWs();
    clients.add(ws);

    const msg: NotificationMessage = {
      type: 'startup',
      title: 'Started',
      body: 'Engine started',
    };

    await channel.send(msg);

    const sent = JSON.parse(ws.send.mock.calls[0][0]);
    expect(sent.level).toBe('info');
  });

  it('broadcasts to multiple clients', async () => {
    const ws1 = createMockWs();
    const ws2 = createMockWs();
    clients.add(ws1);
    clients.add(ws2);

    const msg: NotificationMessage = {
      type: 'report',
      title: 'Daily Report',
      body: 'P&L: +5%',
    };

    await channel.send(msg);

    expect(ws1.send).toHaveBeenCalledOnce();
    expect(ws2.send).toHaveBeenCalledOnce();
  });

  it('skips clients that are not OPEN', async () => {
    const openWs = createMockWs(1); // OPEN
    const closedWs = createMockWs(3); // CLOSED
    clients.add(openWs);
    clients.add(closedWs);

    const msg: NotificationMessage = {
      type: 'trade',
      title: 'Test',
      body: 'Test',
    };

    await channel.send(msg);

    expect(openWs.send).toHaveBeenCalledOnce();
    expect(closedWs.send).not.toHaveBeenCalled();
  });

  it('does nothing when no clients connected', async () => {
    const msg: NotificationMessage = {
      type: 'trade',
      title: 'Test',
      body: 'Test',
    };

    // Should not throw
    await channel.send(msg);
  });

  it('tolerates send errors without throwing', async () => {
    const faultyWs = createMockWs();
    faultyWs.send.mockImplementation(() => { throw new Error('broken pipe'); });
    const goodWs = createMockWs();
    clients.add(faultyWs);
    clients.add(goodWs);

    const msg: NotificationMessage = {
      type: 'alert',
      title: 'Risk',
      body: 'Drawdown exceeded',
    };

    // Should not throw
    await channel.send(msg);

    // The good client should still receive the message
    expect(goodWs.send).toHaveBeenCalledOnce();
  });
});

// ---- Shared Types Tests ----

describe('WsEvent shared types', () => {
  it('WsEvent discriminated union works with type narrowing', () => {
    const events: WsEvent[] = [
      { type: 'price', pair: 'WETH/USDC', price: 2000, timestamp: Date.now() },
      { type: 'signal', signal: { signal: 'BUY', strength: 0.8, strategy: 'test', pair: 'WETH/USDC', price: 2000, timestamp: Date.now(), reason: 'test' } },
      { type: 'trade', trade: { id: 't1', pair: 'WETH/USDC', side: 'BUY', price: 2000, amount: 1, valueUSD: 2000, strategy: 'test' } },
      { type: 'position', action: 'opened', position: { id: 'p1', pair: 'WETH/USDC', side: 'LONG', entryPrice: 2000, currentPrice: 2000, amount: 1, pnlPercent: 0 } },
      { type: 'risk_alert', level: 'stop_loss', message: 'Stop loss hit', timestamp: Date.now() },
      { type: 'order', orderId: 'o1', status: 'filled', details: { pair: 'WETH/USDC', side: 'BUY', type: 'MARKET', price: 2000, amount: 1, filledAmount: 1, timestamp: Date.now() } },
      { type: 'notification', title: 'Test', message: 'Hello', level: 'info', timestamp: Date.now() },
      { type: 'full', data: { running: true } },
    ];

    // Test type narrowing
    for (const event of events) {
      switch (event.type) {
        case 'price':
          expect(event.pair).toBeTypeOf('string');
          expect(event.price).toBeTypeOf('number');
          break;
        case 'signal':
          expect(event.signal.signal).toBeTypeOf('string');
          break;
        case 'trade':
          expect(event.trade.id).toBeTypeOf('string');
          break;
        case 'position':
          expect(event.action).toBeTypeOf('string');
          expect(event.position.id).toBeTypeOf('string');
          break;
        case 'risk_alert':
          expect(event.level).toBeTypeOf('string');
          break;
        case 'order':
          expect(event.orderId).toBeTypeOf('string');
          break;
        case 'notification':
          expect(event.title).toBeTypeOf('string');
          expect(event.level).toBeTypeOf('string');
          break;
        case 'full':
          expect(event.data).toBeDefined();
          break;
      }
    }

    expect(events).toHaveLength(8);
  });
});
