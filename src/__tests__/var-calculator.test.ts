import { describe, it, expect, beforeEach } from 'vitest';
import { VaRCalculator, PositionForVaR } from '../risk/var-calculator';

describe('VaRCalculator', () => {
  let calc: VaRCalculator;

  beforeEach(() => {
    calc = new VaRCalculator();
  });

  // ─── Helper: generate sorted returns from -0.10 to +0.14 (20 values) ───
  function make20Returns(): number[] {
    // Pre-sorted ascending for clarity, but we'll shuffle for realism
    // Values: -0.10, -0.08, -0.06, -0.04, -0.02, 0.00, 0.01, 0.02, 0.03, 0.04,
    //          0.05,  0.06,  0.07,  0.08,  0.09, 0.10, 0.11, 0.12, 0.13, 0.14
    return [
      0.03, -0.06, 0.10, -0.02, 0.07, 0.14, -0.04, 0.01, 0.09, 0.05,
      -0.10, 0.13, 0.00, 0.06, -0.08, 0.11, 0.04, 0.08, 0.02, 0.12,
    ];
  }

  // ─── calculateHistoricalVaR ───

  describe('calculateHistoricalVaR', () => {
    it('returns 0 for empty positions', () => {
      expect(calc.calculateHistoricalVaR([], 0.95)).toBe(0);
    });

    it('returns 0 when returns array is empty', () => {
      const pos: PositionForVaR[] = [{ pair: 'BTC/USDT', valueUSD: 10000, returns: [] }];
      expect(calc.calculateHistoricalVaR(pos, 0.95)).toBe(0);
    });

    it('returns 0 when total value is zero', () => {
      const pos: PositionForVaR[] = [{ pair: 'BTC/USDT', valueUSD: 0, returns: [0.01, -0.01] }];
      expect(calc.calculateHistoricalVaR(pos, 0.95)).toBe(0);
    });

    it('calculates correct VaR for single position with known returns', () => {
      // 20 returns, sorted ascending give:
      // [-0.10, -0.08, -0.06, -0.04, -0.02, 0.00, 0.01, 0.02, 0.03, 0.04,
      //   0.05,  0.06,  0.07,  0.08,  0.09, 0.10, 0.11, 0.12, 0.13, 0.14]
      // 95% VaR: index = floor(20*0.05) = 1 -> sorted[1] = -0.08 -> VaR = 0.08
      // Value = 10000 -> VaR = 800
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(var95).toBeCloseTo(800, 2);
    });

    it('calculates correct VaR at 99% confidence', () => {
      // 99% VaR: index = floor(20*0.01) = 0 -> sorted[0] = -0.10 -> VaR = 0.10
      // Value = 10000 -> VaR = 1000
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const var99 = calc.calculateHistoricalVaR(pos, 0.99);
      expect(var99).toBeCloseTo(1000, 2);
    });

    it('99% VaR >= 95% VaR', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      const var99 = calc.calculateHistoricalVaR(pos, 0.99);
      expect(var99).toBeGreaterThanOrEqual(var95);
    });

    it('correctly weights multiple positions', () => {
      // Two positions with perfectly hedged returns => portfolio returns = 0 => VaR = 0
      const pos: PositionForVaR[] = [
        { pair: 'BTC/USDT', valueUSD: 5000, returns: [0.02, -0.02, 0.02, -0.02, 0.02] },
        { pair: 'ETH/USDT', valueUSD: 5000, returns: [-0.02, 0.02, -0.02, 0.02, -0.02] },
      ];

      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(var95).toBeCloseTo(0, 10);
    });

    it('uses minimum common length of returns', () => {
      // Position A has 5 returns, Position B has 3 returns => uses 3
      const pos: PositionForVaR[] = [
        { pair: 'BTC/USDT', valueUSD: 5000, returns: [0.01, -0.02, 0.03, 0.04, 0.05] },
        { pair: 'ETH/USDT', valueUSD: 5000, returns: [-0.01, 0.02, -0.03] },
      ];

      // portfolio returns (equal weight): [0, 0, 0] => VaR = 0
      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(var95).toBeCloseTo(0, 10);
    });

    it('handles single return correctly', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [-0.05],
      }];

      // sorted = [-0.05], index = floor(1*0.05) = 0, VaR = -(-0.05) * 10000 = 500
      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(var95).toBeCloseTo(500, 2);
    });

    it('handles identical returns (zero loss)', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [0.01, 0.01, 0.01, 0.01, 0.01],
      }];

      // All returns are positive 0.01, so VaR = -0.01 * 10000 = -100
      // That means a "gain", VaR is negative (no risk of loss)
      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(var95).toBeCloseTo(-100, 2);
    });
  });

  // ─── calculateParametricVaR ───

  describe('calculateParametricVaR', () => {
    it('returns 0 for empty positions', () => {
      expect(calc.calculateParametricVaR([], 0.95)).toBe(0);
    });

    it('returns 0 when returns are empty', () => {
      const pos: PositionForVaR[] = [{ pair: 'BTC/USDT', valueUSD: 10000, returns: [] }];
      expect(calc.calculateParametricVaR(pos, 0.95)).toBe(0);
    });

    it('returns 0 when total value is zero', () => {
      const pos: PositionForVaR[] = [{ pair: 'BTC/USDT', valueUSD: 0, returns: [0.01, -0.01] }];
      expect(calc.calculateParametricVaR(pos, 0.95)).toBe(0);
    });

    it('calculates correct parametric VaR for symmetric returns', () => {
      // Returns: [-0.02, 0.02, -0.02, 0.02] => mean = 0
      // Population variance = (0.0004*4) / 4 = 0.0004, stdDev = 0.02
      // VaR95 = 1.645 * 0.02 * 10000 = 329
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [-0.02, 0.02, -0.02, 0.02],
      }];

      const var95 = calc.calculateParametricVaR(pos, 0.95);
      expect(var95).toBeCloseTo(329, 0);
    });

    it('calculates correct VaR at 99% confidence', () => {
      // Same returns as above, VaR99 = 2.326 * 0.02 * 10000 = 465.2
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [-0.02, 0.02, -0.02, 0.02],
      }];

      const var99 = calc.calculateParametricVaR(pos, 0.99);
      expect(var99).toBeCloseTo(465.2, 0);
    });

    it('higher confidence level yields higher VaR', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [0.01, -0.03, 0.02, -0.01, 0.03, -0.02],
      }];

      const var95 = calc.calculateParametricVaR(pos, 0.95);
      const var99 = calc.calculateParametricVaR(pos, 0.99);
      expect(var99).toBeGreaterThan(var95);
    });

    it('returns 0 for identical returns (zero volatility)', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [0.01, 0.01, 0.01, 0.01],
      }];

      // stdDev = 0 => VaR = 0
      const var95 = calc.calculateParametricVaR(pos, 0.95);
      expect(var95).toBe(0);
    });
  });

  // ─── calculateCVaR ───

  describe('calculateCVaR', () => {
    it('returns 0 for empty positions', () => {
      expect(calc.calculateCVaR([], 0.95)).toBe(0);
    });

    it('returns 0 when returns are empty', () => {
      const pos: PositionForVaR[] = [{ pair: 'BTC/USDT', valueUSD: 10000, returns: [] }];
      expect(calc.calculateCVaR(pos, 0.95)).toBe(0);
    });

    it('returns 0 when total value is zero', () => {
      const pos: PositionForVaR[] = [{ pair: 'BTC/USDT', valueUSD: 0, returns: [0.01, -0.01] }];
      expect(calc.calculateCVaR(pos, 0.95)).toBe(0);
    });

    it('CVaR >= VaR for 95% confidence', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      const cvar95 = calc.calculateCVaR(pos, 0.95);
      expect(cvar95).toBeGreaterThanOrEqual(var95);
    });

    it('CVaR >= VaR for 99% confidence', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const var99 = calc.calculateHistoricalVaR(pos, 0.99);
      const cvar99 = calc.calculateCVaR(pos, 0.99);
      expect(cvar99).toBeGreaterThanOrEqual(var99);
    });

    it('calculates correct CVaR with known tail returns', () => {
      // 20 returns sorted:
      // [-0.10, -0.08, -0.06, -0.04, -0.02, 0.00, ..., 0.14]
      // CVaR 95%: cutoff = floor(20*0.05) = 1
      //   tail = sorted[0:1] = [-0.10], avg = -0.10
      //   CVaR = 0.10 * 10000 = 1000
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const cvar95 = calc.calculateCVaR(pos, 0.95);
      expect(cvar95).toBeCloseTo(1000, 2);
    });

    it('calculates CVaR with larger tail', () => {
      // 40 returns with known tail
      // Generate 40 returns where sorted[0..1] = [-0.20, -0.15]
      // CVaR 95%: cutoff = floor(40*0.05) = 2
      //   tail = sorted[0:2] = [-0.20, -0.15], avg = -0.175
      //   CVaR = 0.175 * 10000 = 1750
      const returns = [
        -0.20, -0.15, -0.05, -0.03, -0.02, -0.01, 0.00, 0.01, 0.01, 0.02,
         0.02,  0.03,  0.03,  0.04,  0.04,  0.05,  0.05,  0.06,  0.06,  0.07,
         0.02,  0.03,  0.01, -0.01,  0.04,  0.05,  0.06,  0.07,  0.08,  0.09,
         0.01,  0.02,  0.03,  0.04,  0.05,  0.06,  0.07,  0.08,  0.09,  0.10,
      ];

      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns,
      }];

      const cvar95 = calc.calculateCVaR(pos, 0.95);
      expect(cvar95).toBeCloseTo(1750, 2);
    });

    it('handles single return correctly', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [-0.05],
      }];

      // sorted = [-0.05], cutoff = 0 => returns -sorted[0] * totalValue = 500
      const cvar = calc.calculateCVaR(pos, 0.95);
      expect(cvar).toBeCloseTo(500, 2);
    });
  });

  // ─── calculate (full result) ───

  describe('calculate', () => {
    it('returns all required fields', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const result = calc.calculate(pos);

      expect(result).toHaveProperty('historicalVaR95');
      expect(result).toHaveProperty('historicalVaR99');
      expect(result).toHaveProperty('parametricVaR95');
      expect(result).toHaveProperty('parametricVaR99');
      expect(result).toHaveProperty('cVaR95');
      expect(result).toHaveProperty('cVaR99');
      expect(result).toHaveProperty('portfolioValue');
      expect(result).toHaveProperty('timestamp');
    });

    it('portfolioValue equals sum of position values', () => {
      const pos: PositionForVaR[] = [
        { pair: 'BTC/USDT', valueUSD: 6000, returns: make20Returns() },
        { pair: 'ETH/USDT', valueUSD: 4000, returns: make20Returns() },
      ];

      const result = calc.calculate(pos);
      expect(result.portfolioValue).toBe(10000);
    });

    it('timestamp is recent', () => {
      const before = Date.now();
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [0.01, -0.01],
      }];
      const result = calc.calculate(pos);
      const after = Date.now();

      expect(result.timestamp).toBeGreaterThanOrEqual(before);
      expect(result.timestamp).toBeLessThanOrEqual(after);
    });

    it('returns zero values for empty positions', () => {
      const result = calc.calculate([]);

      expect(result.historicalVaR95).toBe(0);
      expect(result.historicalVaR99).toBe(0);
      expect(result.parametricVaR95).toBe(0);
      expect(result.parametricVaR99).toBe(0);
      expect(result.cVaR95).toBe(0);
      expect(result.cVaR99).toBe(0);
      expect(result.portfolioValue).toBe(0);
    });

    it('99% values are >= 95% values for historical and parametric', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: make20Returns(),
      }];

      const result = calc.calculate(pos);

      expect(result.historicalVaR99).toBeGreaterThanOrEqual(result.historicalVaR95);
      expect(result.parametricVaR99).toBeGreaterThanOrEqual(result.parametricVaR95);
      expect(result.cVaR99).toBeGreaterThanOrEqual(result.cVaR95);
    });
  });

  // ─── Edge cases ───

  describe('edge cases', () => {
    it('handles all zero returns', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [0, 0, 0, 0, 0],
      }];

      expect(calc.calculateHistoricalVaR(pos, 0.95)).toBe(0);
      expect(calc.calculateParametricVaR(pos, 0.95)).toBe(0);
      expect(calc.calculateCVaR(pos, 0.95)).toBe(0);
    });

    it('handles all negative returns', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [-0.05, -0.03, -0.01, -0.04, -0.02],
      }];

      // All returns are negative, so VaR should be positive (a loss)
      expect(calc.calculateHistoricalVaR(pos, 0.95)).toBeGreaterThan(0);
      expect(calc.calculateParametricVaR(pos, 0.95)).toBeGreaterThan(0);
      expect(calc.calculateCVaR(pos, 0.95)).toBeGreaterThan(0);
    });

    it('handles all positive returns', () => {
      const pos: PositionForVaR[] = [{
        pair: 'BTC/USDT',
        valueUSD: 10000,
        returns: [0.01, 0.02, 0.03, 0.04, 0.05],
      }];

      // All positive returns — historical VaR will be negative (no loss)
      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(var95).toBeLessThan(0);
    });

    it('handles many positions with varied weights', () => {
      const pos: PositionForVaR[] = [
        { pair: 'BTC/USDT', valueUSD: 7000, returns: [-0.01, 0.02, -0.03, 0.01, -0.02] },
        { pair: 'ETH/USDT', valueUSD: 2000, returns: [0.03, -0.01, 0.02, -0.02, 0.01] },
        { pair: 'SOL/USDT', valueUSD: 1000, returns: [-0.02, 0.01, -0.01, 0.03, -0.03] },
      ];

      // Just verify it doesn't throw and returns valid numbers
      const var95 = calc.calculateHistoricalVaR(pos, 0.95);
      expect(typeof var95).toBe('number');
      expect(isNaN(var95)).toBe(false);
    });
  });
});
