import { describe, it, expect, vi } from 'vitest';
import {
  pairToBinanceSymbol,
  _parseBinanceTradeMessage,
  _parseBinanceKlineMessage,
  createBinanceWsStream,
  createBinanceKlineStream,
} from '../dex/binance-ws-stream';

// Mock the logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// Mock ws module
vi.mock('ws', () => {
  const { EventEmitter } = require('events');
  class MockWebSocket extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    constructor(public url: string) {
      super();
    }
    ping() {}
    close() {}
    removeAllListeners() {
      super.removeAllListeners();
      return this;
    }
  }
  return { default: MockWebSocket, WebSocket: MockWebSocket };
});

describe('pairToBinanceSymbol', () => {
  it('converts WETH/USDC to ethusdc', () => {
    expect(pairToBinanceSymbol('WETH/USDC')).toBe('ethusdc');
  });

  it('converts WBNB/USDT to bnbusdt', () => {
    expect(pairToBinanceSymbol('WBNB/USDT')).toBe('bnbusdt');
  });

  it('converts WBTC/USDC to btcusdc', () => {
    expect(pairToBinanceSymbol('WBTC/USDC')).toBe('btcusdc');
  });

  it('converts WMATIC/USDT to maticusdt', () => {
    expect(pairToBinanceSymbol('WMATIC/USDT')).toBe('maticusdt');
  });

  it('converts WETH/USDT to ethusdt', () => {
    expect(pairToBinanceSymbol('WETH/USDT')).toBe('ethusdt');
  });

  it('converts WSOL/USDT to solusdt', () => {
    expect(pairToBinanceSymbol('WSOL/USDT')).toBe('solusdt');
  });

  it('converts WAVAX/USDC to avaxusdc', () => {
    expect(pairToBinanceSymbol('WAVAX/USDC')).toBe('avaxusdc');
  });

  it('handles non-wrapped tokens without stripping', () => {
    expect(pairToBinanceSymbol('BTC/USDT')).toBe('btcusdt');
  });

  it('handles tokens that start with W but are not known wrapped tokens', () => {
    expect(pairToBinanceSymbol('WILD/USDT')).toBe('wildusdt');
  });

  it('is case-insensitive for wrapped detection', () => {
    expect(pairToBinanceSymbol('weth/usdc')).toBe('ethusdc');
  });
});

describe('parseBinanceTradeMessage', () => {
  it('parses a standard Binance trade message', () => {
    const msg = {
      e: 'trade',
      E: 1234,
      s: 'ETHUSDC',
      t: 123,
      p: '2050.50',
      q: '0.5',
      T: 1234567890,
    };
    const result = _parseBinanceTradeMessage(msg);
    expect(result).not.toBeNull();
    expect(result!.pair).toBe('ETHUSDC');
    expect(result!.price).toBe(2050.50);
    expect(result!.volume).toBe(0.5);
    expect(result!.timestamp).toBe(1234567890);
  });

  it('parses a combined stream wrapped message', () => {
    const msg = {
      stream: 'ethusdc@trade',
      data: {
        e: 'trade',
        E: 1234,
        s: 'ETHUSDC',
        t: 123,
        p: '3000.00',
        q: '1.0',
        T: 9999999999,
      },
    };
    const result = _parseBinanceTradeMessage(msg);
    expect(result).not.toBeNull();
    expect(result!.pair).toBe('ETHUSDC');
    expect(result!.price).toBe(3000.00);
    expect(result!.volume).toBe(1.0);
    expect(result!.timestamp).toBe(9999999999);
  });

  it('returns null for non-trade events', () => {
    const msg = {
      e: 'kline',
      E: 1234,
      s: 'ETHUSDC',
    };
    expect(_parseBinanceTradeMessage(msg)).toBeNull();
  });

  it('returns null for invalid price', () => {
    const msg = {
      e: 'trade',
      E: 1234,
      s: 'ETHUSDC',
      p: 'invalid',
      q: '0.5',
    };
    expect(_parseBinanceTradeMessage(msg)).toBeNull();
  });

  it('uses E (event time) when T is not present', () => {
    const msg = {
      e: 'trade',
      E: 5555,
      s: 'BTCUSDT',
      p: '67000',
      q: '0.01',
    };
    const result = _parseBinanceTradeMessage(msg);
    expect(result!.timestamp).toBe(5555);
  });
});

describe('parseBinanceKlineMessage', () => {
  it('parses a standard Binance kline message', () => {
    const msg = {
      e: 'kline',
      E: 1234,
      s: 'ETHUSDC',
      k: {
        t: 1000000,
        o: '2040.00',
        h: '2060.00',
        l: '2030.00',
        c: '2050.50',
        v: '100.5',
        T: 1060000,
        x: true,
      },
    };
    const result = _parseBinanceKlineMessage(msg);
    expect(result).not.toBeNull();
    expect(result!.pair).toBe('ETHUSDC');
    expect(result!.price).toBe(2050.50);
    expect(result!.volume).toBe(100.5);
    expect(result!.kline).toBeDefined();
    expect(result!.kline!.timestamp).toBe(1000000);
    expect(result!.kline!.open).toBe(2040);
    expect(result!.kline!.high).toBe(2060);
    expect(result!.kline!.low).toBe(2030);
    expect(result!.kline!.close).toBe(2050.50);
    expect(result!.kline!.volume).toBe(100.5);
    expect(result!.kline!.isClosed).toBe(true);
  });

  it('parses a combined stream wrapped kline message', () => {
    const msg = {
      stream: 'ethusdc@kline_1m',
      data: {
        e: 'kline',
        E: 1234,
        s: 'ETHUSDC',
        k: {
          t: 1000000,
          o: '2040.00',
          h: '2060.00',
          l: '2030.00',
          c: '2055.00',
          v: '50.0',
          T: 1060000,
          x: false,
        },
      },
    };
    const result = _parseBinanceKlineMessage(msg);
    expect(result).not.toBeNull();
    expect(result!.price).toBe(2055);
    expect(result!.kline!.isClosed).toBe(false);
  });

  it('returns null for non-kline events', () => {
    const msg = {
      e: 'trade',
      E: 1234,
      s: 'ETHUSDC',
    };
    expect(_parseBinanceKlineMessage(msg)).toBeNull();
  });

  it('returns null when kline data is missing', () => {
    const msg = {
      e: 'kline',
      E: 1234,
      s: 'ETHUSDC',
    };
    expect(_parseBinanceKlineMessage(msg)).toBeNull();
  });

  it('returns null for invalid close price', () => {
    const msg = {
      e: 'kline',
      E: 1234,
      s: 'ETHUSDC',
      k: {
        t: 1000000,
        o: '2040.00',
        h: '2060.00',
        l: '2030.00',
        c: 'invalid',
        v: '100.5',
        T: 1060000,
        x: true,
      },
    };
    expect(_parseBinanceKlineMessage(msg)).toBeNull();
  });
});

describe('createBinanceWsStream', () => {
  it('creates a WsPriceStream with correct URL for production', () => {
    const stream = createBinanceWsStream(['WETH/USDC']);
    const wsField = (stream as any).config;
    expect(wsField.url).toContain('wss://stream.binance.com:9443');
    expect(wsField.url).toContain('ethusdc@trade');
    stream.disconnect();
  });

  it('creates a WsPriceStream with correct URL for testnet', () => {
    const stream = createBinanceWsStream(['WETH/USDC'], true);
    const wsField = (stream as any).config;
    expect(wsField.url).toContain('wss://testnet.binance.vision');
    expect(wsField.url).toContain('ethusdc@trade');
    stream.disconnect();
  });

  it('supports multiple pairs in a single stream', () => {
    const stream = createBinanceWsStream(['WETH/USDC', 'WBNB/USDT']);
    const wsField = (stream as any).config;
    expect(wsField.url).toContain('ethusdc@trade');
    expect(wsField.url).toContain('bnbusdt@trade');
    expect(wsField.url).toContain('/');
    stream.disconnect();
  });

  it('maps Binance symbol back to original pair name in parseMessage', () => {
    const stream = createBinanceWsStream(['WETH/USDC']);
    const parseMessage = (stream as any).config.parseMessage;
    const result = parseMessage({
      data: {
        e: 'trade',
        E: 1234,
        s: 'ETHUSDC',
        p: '2050.50',
        q: '0.5',
        T: 1234567890,
      },
    });
    expect(result).not.toBeNull();
    expect(result!.pair).toBe('WETH/USDC');
    expect(result!.price).toBe(2050.50);
    stream.disconnect();
  });

  it('returns null from parseMessage for non-trade messages', () => {
    const stream = createBinanceWsStream(['WETH/USDC']);
    const parseMessage = (stream as any).config.parseMessage;
    const result = parseMessage({
      data: {
        e: 'kline',
        E: 1234,
        s: 'ETHUSDC',
      },
    });
    expect(result).toBeNull();
    stream.disconnect();
  });
});

describe('createBinanceKlineStream', () => {
  it('creates a WsPriceStream with correct URL including interval', () => {
    const stream = createBinanceKlineStream(['WETH/USDC'], '1m');
    const wsField = (stream as any).config;
    expect(wsField.url).toContain('ethusdc@kline_1m');
    stream.disconnect();
  });

  it('supports different intervals', () => {
    const stream = createBinanceKlineStream(['WETH/USDC'], '5m');
    const wsField = (stream as any).config;
    expect(wsField.url).toContain('ethusdc@kline_5m');
    stream.disconnect();
  });

  it('maps Binance symbol back to original pair name in parseMessage', () => {
    const stream = createBinanceKlineStream(['WETH/USDC'], '1m');
    const parseMessage = (stream as any).config.parseMessage;
    const result = parseMessage({
      data: {
        e: 'kline',
        E: 1234,
        s: 'ETHUSDC',
        k: {
          t: 1000000,
          o: '2040.00',
          h: '2060.00',
          l: '2030.00',
          c: '2050.50',
          v: '100.5',
          T: 1060000,
          x: true,
        },
      },
    });
    expect(result).not.toBeNull();
    expect(result!.pair).toBe('WETH/USDC');
    expect(result!.price).toBe(2050.50);
    stream.disconnect();
  });

  it('emits kline event with full candle data', () => {
    const stream = createBinanceKlineStream(['WETH/USDC'], '1m');
    const klineHandler = vi.fn();
    stream.on('kline', klineHandler);

    const parseMessage = (stream as any).config.parseMessage;
    parseMessage({
      data: {
        e: 'kline',
        E: 1234,
        s: 'ETHUSDC',
        k: {
          t: 1000000,
          o: '2040.00',
          h: '2060.00',
          l: '2030.00',
          c: '2050.50',
          v: '100.5',
          T: 1060000,
          x: true,
        },
      },
    });

    expect(klineHandler).toHaveBeenCalledWith({
      pair: 'WETH/USDC',
      interval: '1m',
      timestamp: 1000000,
      open: 2040,
      high: 2060,
      low: 2030,
      close: 2050.50,
      volume: 100.5,
      isClosed: true,
    });

    stream.disconnect();
  });

  it('uses testnet URL when specified', () => {
    const stream = createBinanceKlineStream(['WBNB/USDT'], '15m', true);
    const wsField = (stream as any).config;
    expect(wsField.url).toContain('wss://testnet.binance.vision');
    expect(wsField.url).toContain('bnbusdt@kline_15m');
    stream.disconnect();
  });
});
