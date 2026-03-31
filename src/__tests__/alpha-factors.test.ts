import { describe, it, expect, beforeEach } from 'vitest';
import { MomentumFactor } from '../alpha/factors/momentum-factor';
import { MeanReversionFactor } from '../alpha/factors/mean-reversion-factor';
import { VolatilityFactor } from '../alpha/factors/volatility-factor';
import { VolumeFactor } from '../alpha/factors/volume-factor';
import { FundingRateFactor } from '../alpha/factors/funding-rate-factor';
import { FactorRegistry } from '../alpha/factor-registry';
import { FactorCategory, FactorInput } from '../alpha/factor';

// ---- Helper: generate test data ----

function makeFactorInput(overrides: Partial<FactorInput> & { closes: number[] }): FactorInput {
  const closes = overrides.closes;
  const len = closes.length;
  return {
    closes,
    highs: overrides.highs ?? closes.map(c => c * 1.02),
    lows: overrides.lows ?? closes.map(c => c * 0.98),
    volumes: overrides.volumes ?? new Array(len).fill(1000),
    currentPrice: overrides.currentPrice ?? closes[closes.length - 1],
    timestamp: overrides.timestamp ?? Date.now(),
  };
}

/** Generate an ascending price series (uptrend). */
function uptrendCloses(count: number, start: number = 100, step: number = 1): number[] {
  return Array.from({ length: count }, (_, i) => start + i * step);
}

/** Generate a descending price series (downtrend). */
function downtrendCloses(count: number, start: number = 200, step: number = 1): number[] {
  return Array.from({ length: count }, (_, i) => start - i * step);
}

/** Generate a flat price series. */
function flatCloses(count: number, price: number = 100): number[] {
  return new Array(count).fill(price);
}

// ======================================================================
// MomentumFactor Tests
// ======================================================================
describe('MomentumFactor', () => {
  let factor: MomentumFactor;

  beforeEach(() => {
    factor = new MomentumFactor();
  });

  it('should have correct name and category', () => {
    expect(factor.name).toBe('momentum');
    expect(factor.category).toBe(FactorCategory.MOMENTUM);
  });

  it('should return positive value for uptrending data', () => {
    const closes = uptrendCloses(50, 100, 2);
    const data = makeFactorInput({ closes });
    const result = factor.compute(data);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should return negative value for downtrending data', () => {
    const closes = downtrendCloses(50, 200, 2);
    const data = makeFactorInput({ closes });
    const result = factor.compute(data);
    expect(result).toBeLessThan(0);
    expect(result).toBeGreaterThanOrEqual(-1);
  });

  it('should return near zero for flat data', () => {
    const closes = flatCloses(50, 100);
    const data = makeFactorInput({ closes });
    const result = factor.compute(data);
    expect(Math.abs(result)).toBeLessThan(0.3);
  });

  it('should clamp values to [-1, 1]', () => {
    // Strong uptrend
    const closes = uptrendCloses(50, 100, 10);
    const data = makeFactorInput({ closes });
    const result = factor.compute(data);
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should return 0 for insufficient data', () => {
    const data = makeFactorInput({ closes: [100, 101, 102] });
    expect(factor.compute(data)).toBe(0);
  });
});

// ======================================================================
// MeanReversionFactor Tests
// ======================================================================
describe('MeanReversionFactor', () => {
  let factor: MeanReversionFactor;

  beforeEach(() => {
    factor = new MeanReversionFactor();
  });

  it('should have correct name and category', () => {
    expect(factor.name).toBe('mean_reversion');
    expect(factor.category).toBe(FactorCategory.MEAN_REVERSION);
  });

  it('should return negative value when price is at upper band (overbought)', () => {
    // Flat data then a spike up
    const closes = [...flatCloses(19, 100), 120];
    const data = makeFactorInput({ closes, currentPrice: 120 });
    const result = factor.compute(data);
    expect(result).toBeLessThan(0);
    expect(result).toBeGreaterThanOrEqual(-1);
  });

  it('should return positive value when price is at lower band (oversold)', () => {
    // Flat data then a dip down
    const closes = [...flatCloses(19, 100), 80];
    const data = makeFactorInput({ closes, currentPrice: 80 });
    const result = factor.compute(data);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should return near zero when price is at the middle', () => {
    const closes = flatCloses(20, 100);
    const data = makeFactorInput({ closes, currentPrice: 100 });
    const result = factor.compute(data);
    expect(Math.abs(result)).toBeLessThan(0.3);
  });

  it('should return 0 for insufficient data', () => {
    const data = makeFactorInput({ closes: [100, 101] });
    expect(factor.compute(data)).toBe(0);
  });

  it('should clamp values to [-1, 1]', () => {
    // Extreme spike: very far from mean
    const closes = [...flatCloses(19, 100), 200];
    const data = makeFactorInput({ closes, currentPrice: 200 });
    const result = factor.compute(data);
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });
});

// ======================================================================
// VolatilityFactor Tests
// ======================================================================
describe('VolatilityFactor', () => {
  let factor: VolatilityFactor;

  beforeEach(() => {
    factor = new VolatilityFactor();
  });

  it('should have correct name and category', () => {
    expect(factor.name).toBe('volatility');
    expect(factor.category).toBe(FactorCategory.VOLATILITY);
  });

  it('should return negative value for high volatility', () => {
    // First half: small ranges. Second half: large ranges.
    const len = 40;
    const closes: number[] = [];
    const highs: number[] = [];
    const lows: number[] = [];

    for (let i = 0; i < len; i++) {
      const base = 100;
      if (i < 20) {
        // Low volatility period
        closes.push(base);
        highs.push(base + 0.5);
        lows.push(base - 0.5);
      } else {
        // High volatility period
        closes.push(base + (i % 2 === 0 ? 10 : -10));
        highs.push(base + 15);
        lows.push(base - 15);
      }
    }

    const data = makeFactorInput({ closes, highs, lows, currentPrice: closes[len - 1] });
    const result = factor.compute(data);
    expect(result).toBeLessThan(0);
    expect(result).toBeGreaterThanOrEqual(-1);
  });

  it('should return positive or near-zero for low volatility', () => {
    // First half: moderate ranges. Second half: tiny ranges.
    const len = 40;
    const closes: number[] = [];
    const highs: number[] = [];
    const lows: number[] = [];

    for (let i = 0; i < len; i++) {
      const base = 100;
      if (i < 20) {
        // Moderate volatility period
        closes.push(base + (i % 2 === 0 ? 5 : -5));
        highs.push(base + 8);
        lows.push(base - 8);
      } else {
        // Low volatility period
        closes.push(base);
        highs.push(base + 0.1);
        lows.push(base - 0.1);
      }
    }

    const data = makeFactorInput({ closes, highs, lows, currentPrice: closes[len - 1] });
    const result = factor.compute(data);
    expect(result).toBeGreaterThanOrEqual(-0.1);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should return 0 for insufficient data', () => {
    const data = makeFactorInput({ closes: [100, 101, 102] });
    expect(factor.compute(data)).toBe(0);
  });

  it('should clamp values to [-1, 1]', () => {
    const len = 40;
    const closes: number[] = [];
    const highs: number[] = [];
    const lows: number[] = [];

    for (let i = 0; i < len; i++) {
      closes.push(100);
      if (i < 20) {
        highs.push(100.01);
        lows.push(99.99);
      } else {
        highs.push(200);
        lows.push(0.01);
      }
    }

    const data = makeFactorInput({ closes, highs, lows });
    const result = factor.compute(data);
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });
});

// ======================================================================
// VolumeFactor Tests
// ======================================================================
describe('VolumeFactor', () => {
  let factor: VolumeFactor;

  beforeEach(() => {
    factor = new VolumeFactor();
  });

  it('should have correct name and category', () => {
    expect(factor.name).toBe('volume');
    expect(factor.category).toBe(FactorCategory.VOLUME);
  });

  it('should return positive value for rising volume with rising price', () => {
    const closes = uptrendCloses(20, 100, 1);
    const volumes = Array.from({ length: 20 }, (_, i) => 1000 + i * 100); // rising volume
    const data = makeFactorInput({ closes, volumes });
    const result = factor.compute(data);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should return 0 for insufficient data', () => {
    const data = makeFactorInput({ closes: [100, 101] });
    expect(factor.compute(data)).toBe(0);
  });

  it('should handle flat data gracefully', () => {
    const closes = flatCloses(20, 100);
    const volumes = new Array(20).fill(1000);
    const data = makeFactorInput({ closes, volumes });
    const result = factor.compute(data);
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should clamp values to [-1, 1]', () => {
    const closes = downtrendCloses(20, 200, 5);
    const volumes = Array.from({ length: 20 }, (_, i) => 1000 + i * 500);
    const data = makeFactorInput({ closes, volumes });
    const result = factor.compute(data);
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });
});

// ======================================================================
// FundingRateFactor Tests
// ======================================================================
describe('FundingRateFactor', () => {
  it('should have correct name and category', () => {
    const factor = new FundingRateFactor();
    expect(factor.name).toBe('funding_rate');
    expect(factor.category).toBe(FactorCategory.FUNDAMENTAL);
  });

  it('should return 0 when no callback is provided', () => {
    const factor = new FundingRateFactor();
    const data = makeFactorInput({ closes: flatCloses(20) });
    expect(factor.compute(data)).toBe(0);
  });

  it('should return negative for high positive funding rate', () => {
    const factor = new FundingRateFactor(() => 0.05); // 0.05% (very high)
    const data = makeFactorInput({ closes: flatCloses(20) });
    const result = factor.compute(data);
    expect(result).toBeLessThan(0);
    expect(result).toBeGreaterThanOrEqual(-1);
  });

  it('should return positive for high negative funding rate', () => {
    const factor = new FundingRateFactor(() => -0.05); // -0.05%
    const data = makeFactorInput({ closes: flatCloses(20) });
    const result = factor.compute(data);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('should return near zero for neutral funding rate', () => {
    const factor = new FundingRateFactor(() => 0.005); // 0.005% (neutral zone)
    const data = makeFactorInput({ closes: flatCloses(20) });
    const result = factor.compute(data);
    expect(result).toBe(0);
  });

  it('should return 0 for exactly zero funding rate', () => {
    const factor = new FundingRateFactor(() => 0);
    const data = makeFactorInput({ closes: flatCloses(20) });
    expect(factor.compute(data)).toBe(0);
  });

  it('should scale linearly between thresholds', () => {
    // 0.02% is between 0.01% (neutral edge) and 0.03% (strong signal edge)
    const factor = new FundingRateFactor(() => 0.02);
    const data = makeFactorInput({ closes: flatCloses(20) });
    const result = factor.compute(data);
    expect(result).toBeLessThan(0);
    expect(result).toBeGreaterThan(-0.5);
  });

  it('should return 0 when callback returns NaN', () => {
    const factor = new FundingRateFactor(() => NaN);
    const data = makeFactorInput({ closes: flatCloses(20) });
    expect(factor.compute(data)).toBe(0);
  });
});

// ======================================================================
// FactorRegistry Tests
// ======================================================================
describe('FactorRegistry', () => {
  let registry: FactorRegistry;

  beforeEach(() => {
    registry = new FactorRegistry();
  });

  it('should register and retrieve a factor', () => {
    const factor = new MomentumFactor();
    registry.register(factor);
    expect(registry.get('momentum')).toBe(factor);
  });

  it('should return undefined for unknown factor', () => {
    expect(registry.get('nonexistent')).toBeUndefined();
  });

  it('should check if a factor exists with has()', () => {
    const factor = new MomentumFactor();
    registry.register(factor);
    expect(registry.has('momentum')).toBe(true);
    expect(registry.has('nonexistent')).toBe(false);
  });

  it('should return all registered factors with getAll()', () => {
    registry.register(new MomentumFactor());
    registry.register(new MeanReversionFactor());
    registry.register(new VolatilityFactor());
    const all = registry.getAll();
    expect(all).toHaveLength(3);
    expect(all.map(f => f.name).sort()).toEqual(['mean_reversion', 'momentum', 'volatility']);
  });

  it('should filter by category with getByCategory()', () => {
    registry.register(new MomentumFactor());
    registry.register(new MeanReversionFactor());
    registry.register(new VolatilityFactor());
    registry.register(new VolumeFactor());

    const momentum = registry.getByCategory(FactorCategory.MOMENTUM);
    expect(momentum).toHaveLength(1);
    expect(momentum[0].name).toBe('momentum');

    const volume = registry.getByCategory(FactorCategory.VOLUME);
    expect(volume).toHaveLength(1);
    expect(volume[0].name).toBe('volume');
  });

  it('should remove a factor and return true', () => {
    registry.register(new MomentumFactor());
    expect(registry.remove('momentum')).toBe(true);
    expect(registry.has('momentum')).toBe(false);
    expect(registry.getAll()).toHaveLength(0);
  });

  it('should return false when removing nonexistent factor', () => {
    expect(registry.remove('nonexistent')).toBe(false);
  });

  it('should clear all factors', () => {
    registry.register(new MomentumFactor());
    registry.register(new MeanReversionFactor());
    registry.clear();
    expect(registry.getAll()).toHaveLength(0);
    expect(registry.has('momentum')).toBe(false);
  });

  it('should overwrite factor with the same name', () => {
    const factor1 = new MomentumFactor();
    const factor2 = new MomentumFactor();
    registry.register(factor1);
    registry.register(factor2);
    expect(registry.getAll()).toHaveLength(1);
    expect(registry.get('momentum')).toBe(factor2);
  });
});
