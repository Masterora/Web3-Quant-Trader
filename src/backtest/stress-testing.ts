import type { Candle } from '../utils/types';

export interface StressScenario {
  name: string;
  description: string;
  apply(candles: Candle[]): Candle[];
}

export interface StressTestResult {
  scenario: string;
  description: string;
  originalMetrics: { totalReturn: number; maxDrawdown: number; sharpeRatio: number };
  stressedMetrics: { totalReturn: number; maxDrawdown: number; sharpeRatio: number };
  impactPct: {
    returnImpact: number;     // % change from original
    drawdownImpact: number;
    sharpeImpact: number;
  };
}

export class StressTester {
  // Pre-built scenarios
  static flashCrash(dropPercent: number = 30, recoveryCandles: number = 10): StressScenario {
    return {
      name: 'flash_crash',
      description: `${dropPercent}% flash crash with ${recoveryCandles}-candle recovery`,
      apply(candles: Candle[]): Candle[] {
        if (candles.length < recoveryCandles + 2) return [...candles];
        const result = candles.map(c => ({ ...c }));
        // Inject crash at the middle of the data
        const crashIdx = Math.floor(result.length / 2);
        const preCrashPrice = result[crashIdx].close;
        const bottomPrice = preCrashPrice * (1 - dropPercent / 100);

        // Crash candle
        result[crashIdx] = {
          ...result[crashIdx],
          low: bottomPrice,
          close: bottomPrice,
          high: preCrashPrice,
          volume: result[crashIdx].volume * 5,
        };

        // Recovery candles
        for (let i = 1; i <= recoveryCandles && crashIdx + i < result.length; i++) {
          const recovery = bottomPrice + (preCrashPrice - bottomPrice) * (i / recoveryCandles);
          result[crashIdx + i] = {
            ...result[crashIdx + i],
            open: i === 1 ? bottomPrice : result[crashIdx + i - 1].close,
            close: recovery,
            low: Math.min(bottomPrice + (preCrashPrice - bottomPrice) * ((i - 0.5) / recoveryCandles), recovery),
            high: recovery * 1.01,
            volume: result[crashIdx + i].volume * (3 - (i / recoveryCandles) * 2),
          };
        }
        return result;
      },
    };
  }

  static prolongedDrawdown(driftPerCandle: number = -0.002, duration: number = 50): StressScenario {
    return {
      name: 'prolonged_drawdown',
      description: `${duration}-candle drawdown at ${(driftPerCandle * 100).toFixed(2)}% per candle`,
      apply(candles: Candle[]): Candle[] {
        if (candles.length < duration + 2) return [...candles];
        const result = candles.map(c => ({ ...c }));
        const startIdx = Math.floor(result.length / 3);
        let cumulativeFactor = 1;

        for (let i = 0; i < duration && startIdx + i < result.length; i++) {
          cumulativeFactor *= (1 + driftPerCandle);
          const c = result[startIdx + i];
          result[startIdx + i] = {
            ...c,
            open: c.open * cumulativeFactor,
            high: c.high * cumulativeFactor,
            low: c.low * cumulativeFactor,
            close: c.close * cumulativeFactor,
          };
        }
        return result;
      },
    };
  }

  static volatilitySpike(multiplier: number = 3, duration: number = 20): StressScenario {
    return {
      name: 'volatility_spike',
      description: `${multiplier}x volatility for ${duration} candles`,
      apply(candles: Candle[]): Candle[] {
        if (candles.length < duration + 2) return [...candles];
        const result = candles.map(c => ({ ...c }));
        const startIdx = Math.floor(result.length / 2);

        for (let i = 0; i < duration && startIdx + i < result.length; i++) {
          const c = result[startIdx + i];
          const mid = (c.high + c.low) / 2;
          const range = c.high - c.low;
          const newRange = range * multiplier;
          result[startIdx + i] = {
            ...c,
            high: mid + newRange / 2,
            low: mid - newRange / 2,
            volume: c.volume * multiplier,
          };
        }
        return result;
      },
    };
  }

  static liquidityDrought(volumeMultiplier: number = 0.1, duration: number = 30): StressScenario {
    return {
      name: 'liquidity_drought',
      description: `Volume drops to ${(volumeMultiplier * 100).toFixed(0)}% for ${duration} candles`,
      apply(candles: Candle[]): Candle[] {
        if (candles.length < duration + 2) return [...candles];
        const result = candles.map(c => ({ ...c }));
        const startIdx = Math.floor(result.length / 2);

        for (let i = 0; i < duration && startIdx + i < result.length; i++) {
          const c = result[startIdx + i];
          const range = c.high - c.low;
          const widerSpread = range * 2; // wider spreads in illiquid markets
          const mid = (c.high + c.low) / 2;
          result[startIdx + i] = {
            ...c,
            high: mid + widerSpread / 2,
            low: mid - widerSpread / 2,
            volume: c.volume * volumeMultiplier,
          };
        }
        return result;
      },
    };
  }

  static custom(name: string, description: string, transform: (candles: Candle[]) => Candle[]): StressScenario {
    return { name, description, apply: transform };
  }

  // Compare original metrics vs stressed metrics
  static computeImpact(
    original: { totalReturn: number; maxDrawdown: number; sharpeRatio: number },
    stressed: { totalReturn: number; maxDrawdown: number; sharpeRatio: number },
  ): StressTestResult['impactPct'] {
    const safeDiv = (a: number, b: number) => b !== 0 ? ((a - b) / Math.abs(b)) * 100 : 0;
    return {
      returnImpact: safeDiv(stressed.totalReturn, original.totalReturn),
      drawdownImpact: safeDiv(stressed.maxDrawdown, original.maxDrawdown),
      sharpeImpact: safeDiv(stressed.sharpeRatio, original.sharpeRatio),
    };
  }
}
