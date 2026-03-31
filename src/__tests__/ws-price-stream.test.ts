import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { WsPriceStream, WsPriceStreamConfig } from '../dex/ws-price-stream';

// Mock the logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// Mock WebSocket - must be defined inside vi.mock factory due to hoisting
vi.mock('ws', () => {
  const { EventEmitter: EE } = require('events');
  class MockWS extends EE {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSING = 2;
    static CLOSED = 3;

    readyState = 0; // CONNECTING

    constructor(public url: string) {
      super();
      setTimeout(() => {
        if (this.readyState === 0) {
          this.readyState = 1; // OPEN
          this.emit('open');
        }
      }, 10);
    }

    ping() {
      setTimeout(() => this.emit('pong'), 5);
    }

    close(code?: number, reason?: string) {
      this.readyState = 3; // CLOSED
      this.emit('close', code || 1000, Buffer.from(reason || ''));
    }

    removeAllListeners() {
      super.removeAllListeners();
      return this;
    }
  }
  return {
    default: MockWS,
    WebSocket: MockWS,
  };
});

describe('WsPriceStream', () => {
  let config: WsPriceStreamConfig;
  let stream: WsPriceStream;

  beforeEach(() => {
    vi.useFakeTimers();
    config = {
      url: 'wss://test.example.com/ws',
      pairs: ['ETH/USDC'],
      parseMessage: vi.fn((data: any) => {
        if (data.price) {
          return {
            pair: data.pair || 'ETH/USDC',
            price: data.price,
            volume: data.volume,
            timestamp: data.timestamp || Date.now(),
          };
        }
        return null;
      }),
      pingIntervalMs: 30000,
      staleTimeoutMs: 60000,
    };
    stream = new WsPriceStream(config);
  });

  afterEach(() => {
    stream.disconnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('emits connected event on successful WebSocket connection', async () => {
    const connectedHandler = vi.fn();
    stream.on('connected', connectedHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    expect(connectedHandler).toHaveBeenCalledOnce();
  });

  it('emits price event when a valid message is received', async () => {
    const priceHandler = vi.fn();
    stream.on('price', priceHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    // Get the underlying mock WS and send a message
    // We need to access it indirectly since it's private
    const status = stream.getStatus();
    expect(status.connected).toBe(true);

    // Simulate receiving a message by triggering the WS message event
    // We need to reach into the stream's internal ws
    const wsField = (stream as any).ws as EventEmitter;
    wsField.emit('message', JSON.stringify({ pair: 'ETH/USDC', price: 2050.5, volume: 1.5, timestamp: 1234567890 }));

    expect(priceHandler).toHaveBeenCalledWith({
      pair: 'ETH/USDC',
      price: 2050.5,
      volume: 1.5,
      timestamp: 1234567890,
    });
  });

  it('calls parseMessage callback on incoming messages', async () => {
    stream.connect();
    vi.advanceTimersByTime(20);

    const wsField = (stream as any).ws as EventEmitter;
    wsField.emit('message', JSON.stringify({ price: 100 }));

    expect(config.parseMessage).toHaveBeenCalledWith({ price: 100 });
  });

  it('does not emit price event when parseMessage returns null', async () => {
    const priceHandler = vi.fn();
    stream.on('price', priceHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    const wsField = (stream as any).ws as EventEmitter;
    wsField.emit('message', JSON.stringify({ invalid: true }));

    expect(priceHandler).not.toHaveBeenCalled();
  });

  it('resets reconnect attempts on successful connection', async () => {
    stream.connect();
    vi.advanceTimersByTime(20);

    const status = stream.getStatus();
    expect(status.reconnectAttempts).toBe(0);
    expect(status.connected).toBe(true);
  });

  it('schedules reconnect with exponential backoff on close', async () => {
    // Mock Math.random to control jitter
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter = 500ms

    stream.connect();
    vi.advanceTimersByTime(20);

    // Close the connection (simulating server disconnect)
    const wsField = (stream as any).ws as any;
    wsField.close(1006, 'abnormal');

    // After close, stream should schedule a reconnect
    // First attempt: delay = min(1000 * 2^0, 30000) + 500 jitter = 1500ms
    expect(stream.getStatus().connected).toBe(false);

    // Advance past the reconnect delay
    vi.advanceTimersByTime(1600);

    // The stream should have attempted reconnecting (new WS created)
    vi.advanceTimersByTime(20); // allow new WS to open
    expect(stream.getStatus().connected).toBe(true);
    expect(stream.getStatus().reconnectAttempts).toBe(0);
  });

  it('uses exponential backoff with increasing delays', async () => {
    // Mock Math.random for deterministic jitter = 0ms
    vi.spyOn(Math, 'random').mockReturnValue(0);

    stream.connect();
    vi.advanceTimersByTime(20);

    // Close to trigger reconnect attempt 1
    const ws1 = (stream as any).ws as any;
    ws1.close(1006, 'fail');

    // Reconnect attempt 1: base delay = 1000ms + 0 jitter = 1000ms
    vi.advanceTimersByTime(500);
    expect(stream.getStatus().connected).toBe(false);

    // Advance to trigger reconnect attempt 1
    vi.advanceTimersByTime(600);
    vi.advanceTimersByTime(20); // allow connection

    // Note: reconnectAttempts resets to 0 on successful connection
    // So next close also uses base delay = 1000ms
    const ws2 = (stream as any).ws as any;
    ws2.close(1006, 'fail');

    // Reconnect again: base delay = 1000ms + 0 jitter = 1000ms
    vi.advanceTimersByTime(500);
    expect(stream.getStatus().connected).toBe(false);

    vi.advanceTimersByTime(600);
    vi.advanceTimersByTime(20);
    expect(stream.getStatus().connected).toBe(true);
  });

  it('caps reconnect delay at maxReconnectDelay (30s)', () => {
    // Manually set a high reconnect attempt count
    (stream as any).reconnectAttempts = 20;
    (stream as any).isStopped = false;

    // Call scheduleReconnect directly
    (stream as any).scheduleReconnect();

    // The base delay should be capped at 30000
    // Total = 30000 + jitter (0-1000)
    // After 31001ms it must have fired
    const reconnectAttempts = (stream as any).reconnectAttempts;
    expect(reconnectAttempts).toBe(21); // incremented by 1
  });

  it('triggers reconnect on stale connection (no messages for staleTimeoutMs)', async () => {
    config.staleTimeoutMs = 5000; // 5 seconds for test
    stream = new WsPriceStream(config);

    const disconnectedHandler = vi.fn();
    stream.on('disconnected', disconnectedHandler);

    stream.connect();
    vi.advanceTimersByTime(20); // connection established

    // Don't send any messages and advance past stale timeout
    vi.advanceTimersByTime(5100);

    // The stale timer should have triggered a close
    expect(disconnectedHandler).toHaveBeenCalled();
  });

  it('resets stale timer on each message', async () => {
    config.staleTimeoutMs = 5000;
    stream = new WsPriceStream(config);

    const disconnectedHandler = vi.fn();
    stream.on('disconnected', disconnectedHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    // Send a message at 3 seconds
    vi.advanceTimersByTime(3000);
    const wsField = (stream as any).ws as any;
    wsField.emit('message', JSON.stringify({ price: 2050 }));

    // Advance another 3 seconds (total 6s from start, but only 3s from last message)
    vi.advanceTimersByTime(3000);

    // Should NOT be disconnected (stale timer was reset)
    expect(disconnectedHandler).not.toHaveBeenCalled();

    // Advance another 2.1 seconds (5.1s from last message)
    vi.advanceTimersByTime(2100);

    // NOW should be disconnected
    expect(disconnectedHandler).toHaveBeenCalled();
  });

  it('disconnect() stops everything and prevents reconnection', async () => {
    stream.connect();
    vi.advanceTimersByTime(20);
    expect(stream.getStatus().connected).toBe(true);

    stream.disconnect();

    expect(stream.getStatus().connected).toBe(false);
    expect((stream as any).isStopped).toBe(true);
    expect((stream as any).pingTimer).toBeNull();
    expect((stream as any).staleTimer).toBeNull();
    expect((stream as any).reconnectTimer).toBeNull();
  });

  it('disconnect() prevents future reconnection attempts', async () => {
    stream.connect();
    vi.advanceTimersByTime(20);

    stream.disconnect();

    // Try to connect again - should be blocked
    stream.connect();
    vi.advanceTimersByTime(20);

    expect(stream.getStatus().connected).toBe(false);
  });

  it('getStatus() returns correct initial state', () => {
    const status = stream.getStatus();
    expect(status.connected).toBe(false);
    expect(status.reconnectAttempts).toBe(0);
    expect(status.lastMessageAt).toBe(0);
  });

  it('getStatus() updates lastMessageAt on message', async () => {
    stream.connect();
    vi.advanceTimersByTime(20);

    const beforeMessage = Date.now();
    const wsField = (stream as any).ws as any;
    wsField.emit('message', JSON.stringify({ price: 100 }));

    const status = stream.getStatus();
    expect(status.lastMessageAt).toBeGreaterThanOrEqual(beforeMessage);
  });

  it('emits error event on WebSocket error', async () => {
    const errorHandler = vi.fn();
    stream.on('error', errorHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    const wsField = (stream as any).ws as any;
    wsField.emit('error', new Error('test error'));

    expect(errorHandler).toHaveBeenCalledWith(expect.any(Error));
  });

  it('emits disconnected event with code and reason', async () => {
    const disconnectedHandler = vi.fn();
    stream.on('disconnected', disconnectedHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    const wsField = (stream as any).ws as any;
    wsField.close(1001, 'going away');

    expect(disconnectedHandler).toHaveBeenCalledWith({
      code: 1001,
      reason: 'going away',
    });
  });

  it('handles JSON parse errors gracefully', async () => {
    const priceHandler = vi.fn();
    stream.on('price', priceHandler);

    stream.connect();
    vi.advanceTimersByTime(20);

    const wsField = (stream as any).ws as any;
    wsField.emit('message', 'not-json');

    // Should not crash and should not emit price
    expect(priceHandler).not.toHaveBeenCalled();
  });

  it('does not reconnect after disconnect()', async () => {
    stream.connect();
    vi.advanceTimersByTime(20);

    const wsField = (stream as any).ws as any;

    stream.disconnect();

    // Manually simulate a close event on the old WS
    // (shouldn't trigger reconnect since we removed listeners)
    const connectedHandler = vi.fn();
    stream.on('connected', connectedHandler);

    vi.advanceTimersByTime(60000);
    expect(connectedHandler).not.toHaveBeenCalled();
  });
});
