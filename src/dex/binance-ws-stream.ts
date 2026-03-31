import { WsPriceStream, WsPriceStreamConfig } from './ws-price-stream';

/**
 * Convert a trading pair like 'WETH/USDC' to a Binance-compatible lowercase symbol like 'ethusdc'.
 * Strips the leading 'W' from wrapped token names (WETH -> ETH, WBNB -> BNB, WBTC -> BTC, WMATIC -> MATIC).
 */
export function pairToBinanceSymbol(pair: string): string {
  const [base, quote] = pair.split('/');
  const unwrapToken = (t: string): string => {
    // Strip leading 'W' for well-known wrapped tokens
    if (/^W(ETH|BTC|BNB|MATIC|SOL|AVAX)$/i.test(t)) {
      return t.slice(1);
    }
    return t;
  };
  return `${unwrapToken(base).toLowerCase()}${unwrapToken(quote).toLowerCase()}`;
}

/**
 * Parse a Binance trade stream message.
 * Format: {"e":"trade","E":1234,"s":"ETHUSDC","t":123,"p":"2050.50","q":"0.5","T":1234567890}
 */
function parseBinanceTradeMessage(data: any): { pair: string; price: number; volume?: number; timestamp: number } | null {
  // Binance combined stream wraps messages: { stream: "ethusdc@trade", data: { ... } }
  const msg = data.data || data;

  if (msg.e !== 'trade') return null;

  const price = parseFloat(msg.p);
  const volume = parseFloat(msg.q);
  const timestamp = msg.T || msg.E || Date.now();

  if (isNaN(price)) return null;

  return {
    pair: (msg.s as string || '').toUpperCase(),
    price,
    volume,
    timestamp,
  };
}

/**
 * Parse a Binance kline stream message.
 * Format: { "e": "kline", "E": ..., "s": "ETHUSDC", "k": { "t": openTime, "o": "...", "h": "...", "l": "...", "c": "...", "v": "...", "T": closeTime, "x": isClosed } }
 */
function parseBinanceKlineMessage(data: any): { pair: string; price: number; volume?: number; timestamp: number; kline?: { timestamp: number; open: number; high: number; low: number; close: number; volume: number; isClosed: boolean } } | null {
  const msg = data.data || data;

  if (msg.e !== 'kline') return null;

  const k = msg.k;
  if (!k) return null;

  const close = parseFloat(k.c);
  if (isNaN(close)) return null;

  return {
    pair: (msg.s as string || '').toUpperCase(),
    price: close,
    volume: parseFloat(k.v) || 0,
    timestamp: k.T || msg.E || Date.now(),
    kline: {
      timestamp: k.t,
      open: parseFloat(k.o),
      high: parseFloat(k.h),
      low: parseFloat(k.l),
      close: close,
      volume: parseFloat(k.v) || 0,
      isClosed: !!k.x,
    },
  };
}

/**
 * Create a Binance WebSocket trade stream for the given pairs.
 *
 * @param pairs - Array of trading pairs like ['WETH/USDC', 'WBNB/USDT']
 * @param testnet - Whether to use Binance testnet
 * @returns Configured WsPriceStream instance
 */
export function createBinanceWsStream(pairs: string[], testnet = false): WsPriceStream {
  const symbols = pairs.map(pairToBinanceSymbol);
  const streams = symbols.map(s => `${s}@trade`).join('/');

  const baseUrl = testnet
    ? 'wss://testnet.binance.vision'
    : 'wss://stream.binance.com:9443';

  const url = `${baseUrl}/stream?streams=${streams}`;

  // Build a reverse lookup from Binance symbol (uppercase) to original pair name
  const symbolToPair = new Map<string, string>();
  for (let i = 0; i < pairs.length; i++) {
    const binanceSymbol = symbols[i].toUpperCase();
    symbolToPair.set(binanceSymbol, pairs[i]);
  }

  const config: WsPriceStreamConfig = {
    url,
    pairs,
    parseMessage: (data: any) => {
      const result = parseBinanceTradeMessage(data);
      if (!result) return null;

      // Map Binance symbol back to the original pair name
      const originalPair = symbolToPair.get(result.pair);
      if (originalPair) {
        result.pair = originalPair;
      }

      return result;
    },
  };

  return new WsPriceStream(config);
}

/**
 * Create a Binance WebSocket kline (candlestick) stream for the given pairs.
 *
 * @param pairs - Array of trading pairs like ['WETH/USDC', 'WBNB/USDT']
 * @param interval - Kline interval (e.g., '1m', '5m', '15m', '1h', '4h', '1d')
 * @param testnet - Whether to use Binance testnet
 * @returns Configured WsPriceStream that also emits 'kline' events
 */
export function createBinanceKlineStream(pairs: string[], interval: string, testnet = false): WsPriceStream {
  const symbols = pairs.map(pairToBinanceSymbol);
  const streams = symbols.map(s => `${s}@kline_${interval}`).join('/');

  const baseUrl = testnet
    ? 'wss://testnet.binance.vision'
    : 'wss://stream.binance.com:9443';

  const url = `${baseUrl}/stream?streams=${streams}`;

  // Build a reverse lookup from Binance symbol (uppercase) to original pair name
  const symbolToPair = new Map<string, string>();
  for (let i = 0; i < pairs.length; i++) {
    const binanceSymbol = symbols[i].toUpperCase();
    symbolToPair.set(binanceSymbol, pairs[i]);
  }

  // We need a reference to the stream to emit kline events from within parseMessage.
  // Since parseMessage is a closure, we store the reference and set it after construction.
  let streamRef: WsPriceStream | null = null;

  const config: WsPriceStreamConfig = {
    url,
    pairs,
    parseMessage: (data: any) => {
      const result = parseBinanceKlineMessage(data);
      if (!result) return null;

      // Map Binance symbol back to the original pair name
      const originalPair = symbolToPair.get(result.pair);
      if (originalPair) {
        result.pair = originalPair;
      }

      // Emit kline event with full candle data if available
      if (result.kline && streamRef) {
        streamRef.emit('kline', {
          pair: result.pair,
          interval,
          ...result.kline,
        });
      }

      return result;
    },
  };

  const stream = new WsPriceStream(config);
  streamRef = stream;

  return stream;
}

// Re-export for convenience
export { parseBinanceTradeMessage as _parseBinanceTradeMessage };
export { parseBinanceKlineMessage as _parseBinanceKlineMessage };
