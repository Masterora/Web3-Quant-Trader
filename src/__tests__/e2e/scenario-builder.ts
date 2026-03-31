/**
 * Scenario Builder — generates synthetic candle data for E2E testing.
 * Produces deterministic-ish price scenarios: uptrend, downtrend, sideways,
 * flash crash, V-recovery, and arbitrary concatenation.
 */

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

// Use a seeded-like approach for deterministic randomness in tests
let seed = 42;
function seededRandom(): number {
  seed = (seed * 16807 + 0) % 2147483647;
  return (seed - 1) / 2147483646;
}

/** Reset the seed for deterministic scenario generation. */
export function resetSeed(s: number = 42): void {
  seed = s;
}

export class ScenarioBuilder {
  /**
   * Generate candles for a steady uptrend.
   */
  static uptrend(params: {
    startPrice: number;
    candles: number;
    dailyReturn?: number;
    volatility?: number;
  }): Candle[] {
    const dailyReturn = params.dailyReturn ?? 0.01;
    const volatility = params.volatility ?? 0.005;
    const result: Candle[] = [];
    let price = params.startPrice;
    const baseTimestamp = Date.now() - params.candles * 86400000;

    for (let i = 0; i < params.candles; i++) {
      const noise = (seededRandom() - 0.5) * 2 * volatility;
      price = price * (1 + dailyReturn + noise);
      result.push(ScenarioBuilder.makeCandle(price, baseTimestamp + i * 86400000, volatility));
    }

    return result;
  }

  /**
   * Generate candles for a downtrend.
   */
  static downtrend(params: {
    startPrice: number;
    candles: number;
    dailyReturn?: number;
    volatility?: number;
  }): Candle[] {
    const dailyReturn = params.dailyReturn ?? -0.01;
    const volatility = params.volatility ?? 0.005;
    const result: Candle[] = [];
    let price = params.startPrice;
    const baseTimestamp = Date.now() - params.candles * 86400000;

    for (let i = 0; i < params.candles; i++) {
      const noise = (seededRandom() - 0.5) * 2 * volatility;
      price = price * (1 + dailyReturn + noise);
      result.push(ScenarioBuilder.makeCandle(price, baseTimestamp + i * 86400000, volatility));
    }

    return result;
  }

  /**
   * Generate sideways/ranging candles oscillating around a center price.
   */
  static sideways(params: {
    centerPrice: number;
    candles: number;
    range?: number;
    volatility?: number;
  }): Candle[] {
    const range = params.range ?? 0.02; // +/-2% from center
    const volatility = params.volatility ?? 0.005;
    const result: Candle[] = [];
    const baseTimestamp = Date.now() - params.candles * 86400000;

    for (let i = 0; i < params.candles; i++) {
      // Oscillate using sine wave + noise
      const phase = (i / params.candles) * Math.PI * 4; // two full cycles
      const oscillation = Math.sin(phase) * range;
      const noise = (seededRandom() - 0.5) * 2 * volatility;
      const price = params.centerPrice * (1 + oscillation + noise);
      result.push(ScenarioBuilder.makeCandle(price, baseTimestamp + i * 86400000, volatility));
    }

    return result;
  }

  /**
   * Generate a flash crash scenario: normal candles, sudden drop, then gradual recovery.
   */
  static flashCrash(params: {
    startPrice: number;
    preCandles?: number;
    crashPercent: number;
    recoveryCandles?: number;
  }): Candle[] {
    const preCandles = params.preCandles ?? 10;
    const recoveryCandles = params.recoveryCandles ?? 10;
    const volatility = 0.005;
    const result: Candle[] = [];
    const baseTimestamp = Date.now() - (preCandles + 1 + recoveryCandles) * 86400000;
    let price = params.startPrice;
    let ts = baseTimestamp;

    // Pre-crash: normal candles with slight uptrend
    for (let i = 0; i < preCandles; i++) {
      const noise = (seededRandom() - 0.5) * 2 * volatility;
      price = price * (1 + 0.002 + noise);
      result.push(ScenarioBuilder.makeCandle(price, ts, volatility));
      ts += 86400000;
    }

    // The crash candle
    const preCrashPrice = price;
    price = preCrashPrice * (1 - params.crashPercent / 100);
    result.push(ScenarioBuilder.makeCandle(price, ts, volatility * 5)); // high volatility crash candle
    ts += 86400000;

    // Recovery candles: gradually climb back
    const recoveryTarget = preCrashPrice * 0.95; // recover to 95% of pre-crash
    const recoveryStep = (recoveryTarget - price) / recoveryCandles;
    for (let i = 0; i < recoveryCandles; i++) {
      const noise = (seededRandom() - 0.5) * 2 * volatility;
      price = price + recoveryStep + recoveryStep * noise;
      result.push(ScenarioBuilder.makeCandle(price, ts, volatility));
      ts += 86400000;
    }

    return result;
  }

  /**
   * Generate a V-shaped recovery: drop to bottom at midpoint, then recover.
   */
  static vRecovery(params: {
    startPrice: number;
    candles: number;
    dropPercent: number;
  }): Candle[] {
    const volatility = 0.003;
    const result: Candle[] = [];
    const midpoint = Math.floor(params.candles / 2);
    const baseTimestamp = Date.now() - params.candles * 86400000;
    const bottomPrice = params.startPrice * (1 - params.dropPercent / 100);

    for (let i = 0; i < params.candles; i++) {
      let price: number;
      if (i <= midpoint) {
        // Descending leg
        const progress = i / midpoint;
        price = params.startPrice + (bottomPrice - params.startPrice) * progress;
      } else {
        // Ascending leg
        const progress = (i - midpoint) / (params.candles - 1 - midpoint);
        price = bottomPrice + (params.startPrice - bottomPrice) * progress;
      }

      const noise = (seededRandom() - 0.5) * 2 * volatility * price;
      price += noise;
      result.push(ScenarioBuilder.makeCandle(price, baseTimestamp + i * 86400000, volatility));
    }

    return result;
  }

  /**
   * Combine multiple scenarios in sequence, adjusting timestamps to be continuous.
   */
  static concatenate(...scenarios: Candle[][]): Candle[] {
    const result: Candle[] = [];
    let currentTimestamp = Date.now() - scenarios.reduce((sum, s) => sum + s.length, 0) * 86400000;

    for (const scenario of scenarios) {
      for (const candle of scenario) {
        result.push({
          ...candle,
          timestamp: currentTimestamp,
        });
        currentTimestamp += 86400000;
      }
    }

    return result;
  }

  /**
   * Helper to generate a single candle from a close price.
   */
  static makeCandle(close: number, timestamp: number, volatility?: number): Candle {
    const vol = volatility ?? 0.002;
    const variation = close * vol;
    return {
      timestamp,
      open: close - variation / 2,
      high: close + variation,
      low: close - variation,
      close,
      volume: 1000 + seededRandom() * 9000,
    };
  }
}
