import axios from 'axios';
import { getLogger } from '../utils/logger';
import { getConfig } from '../config';
import { Candle } from '../utils/types';
import { insertCandle } from './database';

/**
 * K线数据采集器 - 从 DEX 实时交易构建K线
 */

interface PricePoint {
  price: number;
  volume: number;
  timestamp: number;
}

// 时间间隔对应的毫秒数
const INTERVAL_MS: Record<string, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

export class CandleCollector {
  private priceBuffer: Map<string, PricePoint[]> = new Map();
  private currentCandles: Map<string, Map<string, Candle>> = new Map();
  private intervals: string[];
  private logger = getLogger();

  constructor() {
    const config = getConfig();
    this.intervals = config.dataCollection.candleIntervals;
  }

  /**
   * 接收新的价格数据点
   */
  onPrice(pair: string, price: number, volume: number = 0): void {
    const now = Date.now();
    const point: PricePoint = { price, volume, timestamp: now };

    if (!this.priceBuffer.has(pair)) {
      this.priceBuffer.set(pair, []);
    }
    this.priceBuffer.get(pair)!.push(point);

    // Limit buffer size
    const buf = this.priceBuffer.get(pair)!;
    if (buf.length > 10000) {
      this.priceBuffer.set(pair, buf.slice(-5000));
    }

    // Update current candles for all intervals
    for (const interval of this.intervals) {
      this.updateCandle(pair, interval, point);
    }
  }

  private updateCandle(pair: string, interval: string, point: PricePoint): void {
    const intervalMs = INTERVAL_MS[interval];
    if (!intervalMs) return;

    const candleTimestamp = Math.floor(point.timestamp / intervalMs) * intervalMs;

    if (!this.currentCandles.has(pair)) {
      this.currentCandles.set(pair, new Map());
    }
    const pairCandles = this.currentCandles.get(pair)!;

    const existing = pairCandles.get(interval);

    if (!existing || existing.timestamp !== candleTimestamp) {
      // Save previous candle to DB
      if (existing) {
        insertCandle(pair, interval, existing);
        this.logger.debug(`Candle saved: ${pair} ${interval} O=${existing.open.toFixed(2)} H=${existing.high.toFixed(2)} L=${existing.low.toFixed(2)} C=${existing.close.toFixed(2)}`);
      }

      // Start new candle
      pairCandles.set(interval, {
        timestamp: candleTimestamp,
        open: point.price,
        high: point.price,
        low: point.price,
        close: point.price,
        volume: point.volume,
      });
    } else {
      // Update current candle
      existing.high = Math.max(existing.high, point.price);
      existing.low = Math.min(existing.low, point.price);
      existing.close = point.price;
      existing.volume += point.volume;
    }
  }

  getCurrentCandle(pair: string, interval: string): Candle | null {
    return this.currentCandles.get(pair)?.get(interval) ?? null;
  }

  getCurrentPrice(pair: string): number | null {
    const buf = this.priceBuffer.get(pair);
    if (!buf || buf.length === 0) return null;
    return buf[buf.length - 1].price;
  }

  getPriceHistory(pair: string, minutes: number = 60): PricePoint[] {
    const buf = this.priceBuffer.get(pair) || [];
    const cutoff = Date.now() - minutes * 60_000;
    return buf.filter(p => p.timestamp >= cutoff);
  }

  /**
   * 使用 CoinGecko 免费API填充历史K线
   * 根据数据实际间隔正确分配到对应的 timeframe
   */
  async fillFromCoinGecko(pair: string, coinId: string, days: number = 30): Promise<void> {
    try {
      const url = `https://api.coingecko.com/api/v3/coins/${coinId}/ohlc?vs_currency=usd&days=${days}`;
      const resp = await axios.get(url, { timeout: 8000 });
      const data: number[][] = resp.data;

      if (!data || data.length < 2) {
        this.logger.warn(`No CoinGecko OHLC data for ${pair}`);
        return;
      }

      // 计算 CoinGecko 返回数据的实际间隔
      const dataIntervalMs = data[1][0] - data[0][0];
      const bestInterval = this.findBestMatchingInterval(dataIntervalMs);

      let inserted = 0;
      for (const [ts, open, high, low, close] of data) {
        const candle: Candle = { timestamp: ts, open, high, low, close, volume: 0 };

        // 只写入匹配的 interval 和更大粒度的 interval，防止数据错配
        for (const interval of this.intervals) {
          const intMs = INTERVAL_MS[interval];
          if (!intMs || intMs < dataIntervalMs * 0.8) continue;
          insertCandle(pair, interval, candle);
        }
        inserted++;
      }

      this.logger.info(`Filled ${inserted} historical candles for ${pair} from CoinGecko (source interval: ${bestInterval})`);

      // Rate limit: CoinGecko free API ~10-30 req/min
      await new Promise(resolve => setTimeout(resolve, 2500));
    } catch (err) {
      this.logger.warn(`Failed to fetch CoinGecko data for ${pair}: ${err}`);
    }
  }

  private findBestMatchingInterval(dataIntervalMs: number): string {
    let bestInterval = '4h';
    let bestDiff = Infinity;
    for (const [interval, ms] of Object.entries(INTERVAL_MS)) {
      const diff = Math.abs(ms - dataIntervalMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestInterval = interval;
      }
    }
    return bestInterval;
  }

  /**
   * 生成合成历史K线数据（离线模拟模式使用）
   * 包含趋势周期和震荡周期，使策略能够产生真实的买卖信号
   */
  generateSyntheticCandles(pair: string, basePrice: number, count: number = 500): void {
    const now = Date.now();
    let inserted = 0;

    for (const interval of this.intervals) {
      const intervalMs = INTERVAL_MS[interval];
      if (!intervalMs) continue;

      let price = basePrice;
      let trend = 0; // 当前趋势方向 (-1 ~ +1)
      let trendDuration = 0;
      let trendLength = 0;

      for (let i = count; i > 0; i--) {
        const timestamp = Math.floor((now - i * intervalMs) / intervalMs) * intervalMs;

        // 周期性趋势切换：每隔一段时间开始新趋势
        if (trendDuration >= trendLength) {
          trend = (Math.random() - 0.5) * 2; // -1 ~ +1 趋势强度
          trendLength = Math.floor(Math.random() * 30) + 10; // 10~40 根K线一个趋势
          trendDuration = 0;
        }
        trendDuration++;

        // 趋势分量 + 噪声分量
        const trendComponent = trend * 0.003; // 趋势贡献 ±0.3%
        const noise = (Math.random() - 0.5) * 2 * 0.005; // 噪声 ±0.5%
        const meanReversion = (basePrice - price) / basePrice * 0.003;
        const change = trendComponent + noise + meanReversion;

        const open = price;
        const close = price * (1 + change);
        const intraVolatility = Math.abs(change) + Math.random() * 0.003;
        const high = Math.max(open, close) * (1 + intraVolatility * 0.5);
        const low = Math.min(open, close) * (1 - intraVolatility * 0.5);
        const volume = (Math.random() * 800 + 200) * (1 + Math.abs(trend));

        insertCandle(pair, interval, { timestamp, open, high, low, close, volume });
        price = close;
        inserted++;
      }
    }

    this.logger.info(`Generated ${inserted} synthetic candles for ${pair} (base: $${basePrice})`);
  }

  /**
   * Receive a kline (candlestick) directly from an exchange WebSocket stream.
   * If the candle is closed (isClosed=true), insert it directly into the database
   * as a completed candle. This is more accurate than locally-constructed candles
   * from individual price ticks.
   */
  onExchangeKline(
    pair: string,
    interval: string,
    candle: {
      timestamp: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      isClosed: boolean;
    },
  ): void {
    if (candle.isClosed) {
      // Insert completed candle directly into the database
      insertCandle(pair, interval, {
        timestamp: candle.timestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
      });
      this.logger.debug(
        `Exchange kline saved: ${pair} ${interval} O=${candle.open.toFixed(2)} H=${candle.high.toFixed(2)} L=${candle.low.toFixed(2)} C=${candle.close.toFixed(2)}`,
      );
    } else {
      // For in-progress candles, update the current candle state without persisting
      if (!this.currentCandles.has(pair)) {
        this.currentCandles.set(pair, new Map());
      }
      const pairCandles = this.currentCandles.get(pair)!;
      pairCandles.set(interval, {
        timestamp: candle.timestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
      });
    }
  }

  /**
   * 强制保存当前所有未完成的K线（带错误保护）
   */
  flushAll(): void {
    for (const [pair, intervals] of this.currentCandles) {
      for (const [interval, candle] of intervals) {
        try {
          insertCandle(pair, interval, candle);
        } catch (err) {
          this.logger.error(`Failed to flush candle ${pair}/${interval}: ${err}`);
        }
      }
    }
    this.logger.debug('All current candles flushed to database');
  }
}
