import { describe, it, expect } from 'vitest';
import {
  sma, ema, rsi, macd, bollingerBands,
  atr, stochastic, vwap, obv, williamsR, adx,
  lastValid, lastNValid,
} from '../data/indicators';
import { Candle } from '../utils/types';

// Helper to build candles from close prices
function makeCandles(closes: number[], baseVolume = 100): Candle[] {
  return closes.map((close, i) => ({
    timestamp: 1000000 + i * 60000,
    open: close * 0.999,
    high: close * 1.005,
    low: close * 0.995,
    close,
    volume: baseVolume + Math.sin(i) * 10,
  }));
}

// ========================================
// SMA Tests
// ========================================
describe('sma', () => {
  it('returns correct simple moving average', () => {
    const data = [1, 2, 3, 4, 5];
    const result = sma(data, 3);
    expect(result).toHaveLength(5);
    expect(result[0]).toBeNaN();
    expect(result[1]).toBeNaN();
    expect(result[2]).toBeCloseTo(2, 10);   // (1+2+3) / 3
    expect(result[3]).toBeCloseTo(3, 10);   // (2+3+4) / 3
    expect(result[4]).toBeCloseTo(4, 10);   // (3+4+5) / 3
  });

  it('returns all NaN when data is shorter than period', () => {
    const result = sma([1, 2], 5);
    expect(result).toHaveLength(2);
    result.forEach(v => expect(v).toBeNaN());
  });

  it('works with period = 1', () => {
    const data = [10, 20, 30];
    const result = sma(data, 1);
    expect(result).toEqual([10, 20, 30]);
  });

  it('handles empty array', () => {
    expect(sma([], 3)).toEqual([]);
  });

  it('handles all-same values', () => {
    const data = [5, 5, 5, 5, 5];
    const result = sma(data, 3);
    expect(result[2]).toBeCloseTo(5, 10);
    expect(result[4]).toBeCloseTo(5, 10);
  });
});

// ========================================
// EMA Tests
// ========================================
describe('ema', () => {
  it('first valid EMA equals SMA of the same period', () => {
    const data = [22, 24, 23, 25, 26, 28, 27, 29, 30, 31];
    const result = ema(data, 5);
    // First 4 are NaN, index 4 should be SMA of first 5
    const expectedFirstEma = (22 + 24 + 23 + 25 + 26) / 5;
    expect(result[4]).toBeCloseTo(expectedFirstEma, 10);
  });

  it('returns all NaN when data is shorter than period', () => {
    const result = ema([1, 2, 3], 5);
    expect(result).toHaveLength(3);
    result.forEach(v => expect(v).toBeNaN());
  });

  it('output length matches input length', () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result = ema(data, 3);
    expect(result).toHaveLength(data.length);
  });

  it('EMA converges on constant data', () => {
    const data = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10];
    const result = ema(data, 3);
    // After warmup, all values should be 10
    for (let i = 2; i < result.length; i++) {
      expect(result[i]).toBeCloseTo(10, 10);
    }
  });

  it('handles empty array', () => {
    expect(ema([], 3)).toEqual([]);
  });
});

// ========================================
// RSI Tests
// ========================================
describe('rsi', () => {
  it('returns values between 0 and 100', () => {
    const data = [44, 44.34, 44.09, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84,
                  46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41,
                  46.22, 45.64];
    const result = rsi(data, 14);
    result.forEach(v => {
      if (!isNaN(v)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
    });
  });

  it('returns 100 when price only goes up', () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
    const result = rsi(data, 14);
    const lastRsi = lastValid(result);
    expect(lastRsi).toBe(100);
  });

  it('first period values are NaN', () => {
    const data = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5);
    const result = rsi(data, 14);
    for (let i = 0; i < 14; i++) {
      expect(result[i]).toBeNaN();
    }
    expect(result[14]).not.toBeNaN();
  });

  it('returns all NaN when data is too short', () => {
    const result = rsi([1, 2, 3], 14);
    result.forEach(v => expect(v).toBeNaN());
  });

  it('handles empty array', () => {
    expect(rsi([], 14)).toEqual([]);
  });
});

// ========================================
// MACD Tests
// ========================================
describe('macd', () => {
  it('returns three arrays of same length as input', () => {
    const data = Array.from({ length: 50 }, (_, i) => 100 + Math.sin(i * 0.1) * 10);
    const result = macd(data);
    expect(result.macd).toHaveLength(50);
    expect(result.signal).toHaveLength(50);
    expect(result.histogram).toHaveLength(50);
  });

  it('MACD line equals fast EMA minus slow EMA', () => {
    const data = Array.from({ length: 50 }, (_, i) => 100 + i * 0.5);
    const result = macd(data, 12, 26, 9);
    const fastEma = ema(data, 12);
    const slowEma = ema(data, 26);

    for (let i = 0; i < data.length; i++) {
      if (!isNaN(result.macd[i])) {
        expect(result.macd[i]).toBeCloseTo(fastEma[i] - slowEma[i], 8);
      }
    }
  });

  it('histogram equals MACD minus signal', () => {
    const data = Array.from({ length: 60 }, (_, i) => 50 + Math.sin(i * 0.2) * 20);
    const result = macd(data);
    for (let i = 0; i < data.length; i++) {
      if (!isNaN(result.histogram[i]) && !isNaN(result.signal[i]) && !isNaN(result.macd[i])) {
        expect(result.histogram[i]).toBeCloseTo(result.macd[i] - result.signal[i], 8);
      }
    }
  });

  it('handles empty array', () => {
    const result = macd([]);
    expect(result.macd).toEqual([]);
    expect(result.signal).toEqual([]);
    expect(result.histogram).toEqual([]);
  });
});

// ========================================
// Bollinger Bands Tests
// ========================================
describe('bollingerBands', () => {
  it('middle band equals SMA', () => {
    const data = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5);
    const result = bollingerBands(data, 20, 2);
    const smaValues = sma(data, 20);
    for (let i = 0; i < data.length; i++) {
      if (!isNaN(result.middle[i])) {
        expect(result.middle[i]).toBeCloseTo(smaValues[i], 10);
      }
    }
  });

  it('upper > middle > lower when data has variance', () => {
    const data = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 10);
    const result = bollingerBands(data, 20, 2);
    for (let i = 0; i < data.length; i++) {
      if (!isNaN(result.upper[i])) {
        expect(result.upper[i]).toBeGreaterThan(result.middle[i]);
        expect(result.middle[i]).toBeGreaterThan(result.lower[i]);
      }
    }
  });

  it('%B is 0 at lower band and 1 at upper band', () => {
    // With constant data, all bands collapse to same value, %B = 0.5
    const data = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10];
    const result = bollingerBands(data, 20, 2);
    const lastPctB = lastValid(result.percentB);
    expect(lastPctB).toBeCloseTo(0.5, 5);
  });

  it('bandwidth is non-negative', () => {
    const data = Array.from({ length: 30 }, (_, i) => 50 + Math.random() * 10);
    const result = bollingerBands(data, 20, 2);
    result.bandwidth.forEach(v => {
      if (!isNaN(v)) expect(v).toBeGreaterThanOrEqual(0);
    });
  });

  it('handles empty array', () => {
    const result = bollingerBands([], 20, 2);
    expect(result.upper).toEqual([]);
    expect(result.middle).toEqual([]);
    expect(result.lower).toEqual([]);
  });
});

// ========================================
// ATR Tests
// ========================================
describe('atr', () => {
  it('returns positive values after warmup', () => {
    const candles = makeCandles(Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5));
    const result = atr(candles, 14);
    for (let i = 13; i < result.length; i++) {
      if (!isNaN(result[i])) {
        expect(result[i]).toBeGreaterThan(0);
      }
    }
  });

  it('returns all NaN for insufficient data', () => {
    const candles = makeCandles([100, 101, 102]);
    const result = atr(candles, 14);
    result.forEach(v => expect(v).toBeNaN());
  });

  it('output length matches input length', () => {
    const candles = makeCandles(Array.from({ length: 20 }, (_, i) => 50 + i));
    const result = atr(candles, 14);
    expect(result).toHaveLength(20);
  });
});

// ========================================
// Stochastic Tests
// ========================================
describe('stochastic', () => {
  it('K values are between 0 and 100', () => {
    const candles = makeCandles(Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i * 0.3) * 10));
    const result = stochastic(candles, 14, 3);
    result.k.forEach(v => {
      if (!isNaN(v)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
    });
  });

  it('output arrays have same length as input', () => {
    const candles = makeCandles(Array.from({ length: 25 }, () => 50 + Math.random() * 10));
    const result = stochastic(candles, 14, 3);
    expect(result.k).toHaveLength(25);
    expect(result.d).toHaveLength(25);
  });
});

// ========================================
// VWAP Tests
// ========================================
describe('vwap', () => {
  it('returns values for all candles', () => {
    const candles = makeCandles([100, 101, 102, 103, 104]);
    const result = vwap(candles);
    expect(result).toHaveLength(5);
    result.forEach(v => expect(v).not.toBeNaN());
  });

  it('first VWAP equals first typical price when single candle', () => {
    const candles = makeCandles([100]);
    const result = vwap(candles);
    const expectedTP = (candles[0].high + candles[0].low + candles[0].close) / 3;
    expect(result[0]).toBeCloseTo(expectedTP, 5);
  });
});

// ========================================
// OBV Tests
// ========================================
describe('obv', () => {
  it('starts at 0', () => {
    const candles = makeCandles([100, 101, 102]);
    const result = obv(candles);
    expect(result[0]).toBe(0);
  });

  it('increases on up candles and decreases on down candles', () => {
    const candles = makeCandles([100, 105, 103]);
    const result = obv(candles);
    expect(result[1]).toBeGreaterThan(result[0]); // up
    expect(result[2]).toBeLessThan(result[1]);    // down
  });

  it('stays flat on unchanged close', () => {
    const candles = makeCandles([100, 100, 100]);
    const result = obv(candles);
    expect(result[1]).toBe(0);
    expect(result[2]).toBe(0);
  });

  it('output length matches input length', () => {
    const candles = makeCandles(Array.from({ length: 10 }, () => 100));
    expect(obv(candles)).toHaveLength(10);
  });
});

// ========================================
// Williams %R Tests
// ========================================
describe('williamsR', () => {
  it('values are between -100 and 0', () => {
    const candles = makeCandles(Array.from({ length: 20 }, (_, i) => 50 + Math.sin(i) * 5));
    const result = williamsR(candles, 14);
    result.forEach(v => {
      if (!isNaN(v)) {
        expect(v).toBeGreaterThanOrEqual(-100);
        expect(v).toBeLessThanOrEqual(0);
      }
    });
  });

  it('first period-1 values are NaN', () => {
    const candles = makeCandles(Array.from({ length: 20 }, (_, i) => 50 + i));
    const result = williamsR(candles, 14);
    for (let i = 0; i < 13; i++) {
      expect(result[i]).toBeNaN();
    }
    expect(result[13]).not.toBeNaN();
  });
});

// ========================================
// ADX Tests
// ========================================
describe('adx', () => {
  it('returns three arrays of same length as input', () => {
    const candles = makeCandles(Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i * 0.2) * 10));
    const result = adx(candles, 14);
    expect(result.adx).toHaveLength(40);
    expect(result.plusDI).toHaveLength(40);
    expect(result.minusDI).toHaveLength(40);
  });

  it('ADX values are non-negative', () => {
    const candles = makeCandles(Array.from({ length: 50 }, (_, i) => 100 + Math.sin(i * 0.15) * 15));
    const result = adx(candles, 14);
    result.adx.forEach(v => {
      if (!isNaN(v)) expect(v).toBeGreaterThanOrEqual(0);
    });
  });

  it('returns all NaN for insufficient data', () => {
    const candles = makeCandles([100, 101, 102]);
    const result = adx(candles, 14);
    result.adx.forEach(v => expect(v).toBeNaN());
  });
});

// ========================================
// Helper Functions Tests
// ========================================
describe('lastValid', () => {
  it('returns last non-NaN value', () => {
    expect(lastValid([NaN, 1, 2, 3, NaN])).toBe(3);
  });

  it('returns NaN for all-NaN array', () => {
    expect(lastValid([NaN, NaN, NaN])).toBeNaN();
  });

  it('returns NaN for empty array', () => {
    expect(lastValid([])).toBeNaN();
  });
});

describe('lastNValid', () => {
  it('returns last N non-NaN values in order', () => {
    expect(lastNValid([NaN, 1, NaN, 2, 3, NaN, 4, 5], 3)).toEqual([3, 4, 5]);
  });

  it('returns fewer if not enough valid values', () => {
    expect(lastNValid([NaN, 1, NaN], 5)).toEqual([1]);
  });

  it('returns empty for all-NaN array', () => {
    expect(lastNValid([NaN, NaN], 3)).toEqual([]);
  });
});
