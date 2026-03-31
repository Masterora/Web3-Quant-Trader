import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  StrategyTemplate,
  TemplateStrategy,
  validateTemplate,
  createStrategyFromTemplate,
} from '../strategies/template-engine';
import { Candle } from '../utils/types';

// Import JSON templates
import goldenCrossTemplate from '../strategies/templates/golden-cross.json';
import rsiDivergenceTemplate from '../strategies/templates/rsi-divergence.json';
import breakoutPullbackTemplate from '../strategies/templates/breakout-pullback.json';

// Mock logger to avoid Winston initialization
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// ---- Helpers ----

function makeCandle(close: number, timestamp?: number, opts?: Partial<Candle>): Candle {
  return {
    timestamp: timestamp ?? Date.now(),
    open: opts?.open ?? close * 0.99,
    high: opts?.high ?? close * 1.01,
    low: opts?.low ?? close * 0.98,
    close,
    volume: opts?.volume ?? 1000,
  };
}

/** Create an ascending price series (prices go from `start` upward) */
function makeAscendingCandles(count: number, start: number = 100, step: number = 1): Candle[] {
  return Array.from({ length: count }, (_, i) =>
    makeCandle(start + i * step, 1000000 + i * 60000),
  );
}

/** Create a descending price series */
function makeDescendingCandles(count: number, start: number = 200, step: number = 1): Candle[] {
  return Array.from({ length: count }, (_, i) =>
    makeCandle(start - i * step, 1000000 + i * 60000),
  );
}

/** Create flat candles (same price) */
function makeFlatCandles(count: number, price: number = 100): Candle[] {
  return Array.from({ length: count }, (_, i) =>
    makeCandle(price, 1000000 + i * 60000),
  );
}

/**
 * Create candles where short SMA(10) crosses above long SMA(30).
 * The crossover must happen at the very last candle so lastTwoValid detects it.
 * Strategy: 39 flat candles at 100, then one big spike at the end.
 * At second-to-last bar: SMA(10)=100, SMA(30)=100 (equal, satisfies <=)
 * At last bar: SMA(10) jumps up more than SMA(30) due to shorter window.
 */
function makeGoldenCrossCandles(): Candle[] {
  const candles: Candle[] = [];
  // 39 candles at price 100
  for (let i = 0; i < 39; i++) {
    candles.push(makeCandle(100, 1000000 + i * 60000));
  }
  // Last candle spikes to 400 — SMA(10)=130, SMA(30)=110, cross_above triggers
  candles.push(makeCandle(400, 1000000 + 39 * 60000));
  return candles;
}

/**
 * Create candles where short SMA(10) crosses below long SMA(30).
 * Strategy: 39 flat candles at 200, then one big drop.
 * At second-to-last: SMA(10)=200, SMA(30)=200 (equal, satisfies >=)
 * At last bar: SMA(10) drops more than SMA(30) due to shorter window.
 */
function makeDeathCrossCandles(): Candle[] {
  const candles: Candle[] = [];
  // 39 candles at price 200
  for (let i = 0; i < 39; i++) {
    candles.push(makeCandle(200, 1000000 + i * 60000));
  }
  // Last candle drops to 50 — SMA(10)=185, SMA(30)=195, cross_below triggers
  candles.push(makeCandle(50, 1000000 + 39 * 60000));
  return candles;
}

// ---- Tests ----

describe('validateTemplate', () => {
  it('should accept a valid template', () => {
    const result = validateTemplate(goldenCrossTemplate as StrategyTemplate);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('should reject a template with missing name', () => {
    const tmpl: StrategyTemplate = {
      name: '',
      version: '1.0.0',
      nodes: [{ id: 's1', type: 'signal', config: { action: 'BUY' } }],
      edges: [],
    };
    const result = validateTemplate(tmpl);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Template must have a name');
  });

  it('should reject a template with no nodes', () => {
    const tmpl: StrategyTemplate = {
      name: 'test',
      version: '1.0.0',
      nodes: [],
      edges: [],
    };
    const result = validateTemplate(tmpl);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Template must have at least one node');
  });

  it('should reject a template with no signal node', () => {
    const tmpl: StrategyTemplate = {
      name: 'test',
      version: '1.0.0',
      nodes: [
        { id: 'ind1', type: 'indicator', config: { indicator: 'SMA', params: { period: 10 } } },
      ],
      edges: [],
    };
    const result = validateTemplate(tmpl);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Template must have at least one signal node');
  });

  it('should reject edges referencing non-existent "from" node', () => {
    const tmpl: StrategyTemplate = {
      name: 'test',
      version: '1.0.0',
      nodes: [{ id: 's1', type: 'signal', config: { action: 'BUY' } }],
      edges: [{ from: 'nonexistent', to: 's1' }],
    };
    const result = validateTemplate(tmpl);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('nonexistent'))).toBe(true);
  });

  it('should reject edges referencing non-existent "to" node', () => {
    const tmpl: StrategyTemplate = {
      name: 'test',
      version: '1.0.0',
      nodes: [{ id: 's1', type: 'signal', config: { action: 'BUY' } }],
      edges: [{ from: 's1', to: 'nonexistent' }],
    };
    const result = validateTemplate(tmpl);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('nonexistent'))).toBe(true);
  });

  it('should report multiple errors at once', () => {
    const tmpl: StrategyTemplate = {
      name: '',
      version: '1.0.0',
      nodes: [],
      edges: [{ from: 'a', to: 'b' }],
    };
    const result = validateTemplate(tmpl);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('should validate the RSI divergence template', () => {
    const result = validateTemplate(rsiDivergenceTemplate as StrategyTemplate);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('should validate the breakout pullback template', () => {
    const result = validateTemplate(breakoutPullbackTemplate as StrategyTemplate);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });
});

describe('createStrategyFromTemplate', () => {
  it('should create a strategy from a valid template', () => {
    const strategy = createStrategyFromTemplate(goldenCrossTemplate as StrategyTemplate);
    expect(strategy).toBeInstanceOf(TemplateStrategy);
    expect(strategy.name).toBe('golden_cross');
  });

  it('should throw on an invalid template', () => {
    const tmpl: StrategyTemplate = {
      name: '',
      version: '1.0.0',
      nodes: [],
      edges: [],
    };
    expect(() => createStrategyFromTemplate(tmpl)).toThrow('Invalid template');
  });

  it('should create a strategy from RSI divergence template', () => {
    const strategy = createStrategyFromTemplate(rsiDivergenceTemplate as StrategyTemplate);
    expect(strategy.name).toBe('rsi_divergence');
  });

  it('should create a strategy from breakout pullback template', () => {
    const strategy = createStrategyFromTemplate(breakoutPullbackTemplate as StrategyTemplate);
    expect(strategy.name).toBe('breakout_pullback');
  });
});

describe('TemplateStrategy', () => {
  it('should have the correct name from template', () => {
    const strategy = new TemplateStrategy(goldenCrossTemplate as StrategyTemplate);
    expect(strategy.name).toBe('golden_cross');
  });

  it('should return a reasonable minCandlesRequired', () => {
    const strategy = new TemplateStrategy(goldenCrossTemplate as StrategyTemplate);
    // Golden cross has SMA(30), so min should be >= 35
    expect(strategy.getMinCandlesRequired()).toBeGreaterThanOrEqual(35);
  });

  it('should return HOLD with insufficient candles (< 2)', async () => {
    const strategy = new TemplateStrategy(goldenCrossTemplate as StrategyTemplate);
    const result = await strategy.analyze([makeCandle(100)], 'BTC/USDT', 100);
    expect(result.signal).toBe('HOLD');
    expect(result.reason).toContain('Insufficient');
  });

  it('should return HOLD with empty candles', async () => {
    const strategy = new TemplateStrategy(goldenCrossTemplate as StrategyTemplate);
    const result = await strategy.analyze([], 'BTC/USDT', 100);
    expect(result.signal).toBe('HOLD');
  });

  it('should set pair and strategy fields correctly', async () => {
    const strategy = new TemplateStrategy(goldenCrossTemplate as StrategyTemplate);
    const candles = makeFlatCandles(50);
    const result = await strategy.analyze(candles, 'ETH/USDT', 100);
    expect(result.pair).toBe('ETH/USDT');
    expect(result.strategy).toBe('golden_cross');
  });

  it('should return HOLD when flat data produces no crossover', async () => {
    const strategy = new TemplateStrategy(goldenCrossTemplate as StrategyTemplate);
    const candles = makeFlatCandles(50, 100);
    const result = await strategy.analyze(candles, 'BTC/USDT', 100);
    expect(result.signal).toBe('HOLD');
  });
});

describe('Golden Cross Template', () => {
  it('should produce BUY signal on golden cross (short SMA crosses above long SMA)', async () => {
    const strategy = createStrategyFromTemplate(goldenCrossTemplate as StrategyTemplate);
    const candles = makeGoldenCrossCandles();
    const result = await strategy.analyze(candles, 'BTC/USDT', 400);
    expect(result.signal).toBe('BUY');
    expect(result.strength).toBe(0.7);
  });

  it('should produce SELL signal on death cross (short SMA crosses below long SMA)', async () => {
    const strategy = createStrategyFromTemplate(goldenCrossTemplate as StrategyTemplate);
    const candles = makeDeathCrossCandles();
    const result = await strategy.analyze(candles, 'BTC/USDT', 50);
    expect(result.signal).toBe('SELL');
    expect(result.strength).toBe(0.7);
  });

  it('should return HOLD when there is no crossover', async () => {
    const strategy = createStrategyFromTemplate(goldenCrossTemplate as StrategyTemplate);
    // Steady ascending — short SMA always above long SMA, but no crossing event
    const candles = makeAscendingCandles(50, 100, 0.5);
    const result = await strategy.analyze(candles, 'BTC/USDT', 125);
    expect(result.signal).toBe('HOLD');
  });
});

describe('RSI Divergence Template', () => {
  it('should produce BUY signal when RSI is below 30 (oversold)', async () => {
    const strategy = createStrategyFromTemplate(rsiDivergenceTemplate as StrategyTemplate);
    // Create a series of declining candles to push RSI low
    const candles: Candle[] = [];
    let price = 200;
    for (let i = 0; i < 30; i++) {
      price -= 3; // steady decline
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const currentPrice = candles[candles.length - 1].close;
    const result = await strategy.analyze(candles, 'BTC/USDT', currentPrice);
    expect(result.signal).toBe('BUY');
    expect(result.strength).toBe(0.8);
  });

  it('should produce SELL signal when RSI is above 70 (overbought)', async () => {
    const strategy = createStrategyFromTemplate(rsiDivergenceTemplate as StrategyTemplate);
    // Create a series of steeply ascending candles to push RSI high
    const candles: Candle[] = [];
    let price = 100;
    for (let i = 0; i < 30; i++) {
      price += 3; // steady rise
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const currentPrice = candles[candles.length - 1].close;
    const result = await strategy.analyze(candles, 'BTC/USDT', currentPrice);
    expect(result.signal).toBe('SELL');
    expect(result.strength).toBe(0.8);
  });

  it('should return HOLD when RSI is in neutral zone', async () => {
    const strategy = createStrategyFromTemplate(rsiDivergenceTemplate as StrategyTemplate);
    // A gentle ascending with enough randomness to keep RSI around 50
    const candles: Candle[] = [];
    for (let i = 0; i < 30; i++) {
      // alternating up/down to keep RSI neutral
      const price = 100 + (i % 2 === 0 ? 1 : -1) * 0.5;
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const currentPrice = candles[candles.length - 1].close;
    const result = await strategy.analyze(candles, 'BTC/USDT', currentPrice);
    expect(result.signal).toBe('HOLD');
  });
});

describe('Breakout Pullback Template', () => {
  it('should produce BUY signal when price is above Bollinger upper band', async () => {
    const strategy = createStrategyFromTemplate(breakoutPullbackTemplate as StrategyTemplate);
    // Create stable candles then a big spike to push price above upper BB
    const candles: Candle[] = [];
    for (let i = 0; i < 25; i++) {
      candles.push(makeCandle(100, 1000000 + i * 60000));
    }
    // Spike the last candle
    candles.push(makeCandle(130, 1000000 + 25 * 60000));

    const result = await strategy.analyze(candles, 'BTC/USDT', 130);
    expect(result.signal).toBe('BUY');
    expect(result.strength).toBe(0.75);
  });

  it('should produce SELL signal when price is below Bollinger lower band', async () => {
    const strategy = createStrategyFromTemplate(breakoutPullbackTemplate as StrategyTemplate);
    const candles: Candle[] = [];
    for (let i = 0; i < 25; i++) {
      candles.push(makeCandle(100, 1000000 + i * 60000));
    }
    // Drop the last candle significantly
    candles.push(makeCandle(70, 1000000 + 25 * 60000));

    const result = await strategy.analyze(candles, 'BTC/USDT', 70);
    expect(result.signal).toBe('SELL');
    expect(result.strength).toBe(0.75);
  });

  it('should return HOLD when price is within Bollinger bands', async () => {
    const strategy = createStrategyFromTemplate(breakoutPullbackTemplate as StrategyTemplate);
    const candles = makeFlatCandles(30, 100);
    const result = await strategy.analyze(candles, 'BTC/USDT', 100);
    expect(result.signal).toBe('HOLD');
  });
});

describe('Indicator computations within template', () => {
  it('SMA indicator node produces correct values', async () => {
    // SMA of 10 values [1..10] with period 10 = 5.5
    const tmpl: StrategyTemplate = {
      name: 'sma_test',
      version: '1.0.0',
      nodes: [
        { id: 'sma', type: 'indicator', config: { indicator: 'SMA', params: { period: 5 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gt', threshold: 8 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.9 } },
      ],
      edges: [
        { from: 'sma', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };
    // SMA(5) of [6,7,8,9,10] = 8, so SMA(5) of last 5 values of [1..10] = 8
    const candles = Array.from({ length: 10 }, (_, i) =>
      makeCandle(i + 1, 1000000 + i * 60000),
    );
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 10);
    // SMA of last 5 closes [6,7,8,9,10] = 8, 8 > 8 is false
    expect(result.signal).toBe('HOLD');

    // Now with threshold 7.5 (8 > 7.5 = true)
    tmpl.nodes[1].config.threshold = 7.5;
    const strategy2 = createStrategyFromTemplate(tmpl);
    const result2 = await strategy2.analyze(candles, 'TEST', 10);
    expect(result2.signal).toBe('BUY');
  });

  it('EMA indicator node produces correct values', async () => {
    const tmpl: StrategyTemplate = {
      name: 'ema_test',
      version: '1.0.0',
      nodes: [
        { id: 'ema_node', type: 'indicator', config: { indicator: 'EMA', params: { period: 5 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gt', threshold: 50 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.6 } },
      ],
      edges: [
        { from: 'ema_node', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    // Ascending prices: EMA of last value should be > 50
    const candles = makeAscendingCandles(20, 50, 2);
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 88);
    expect(result.signal).toBe('BUY');
    expect(result.strength).toBe(0.6);
  });

  it('RSI indicator node produces correct values for oversold', async () => {
    const tmpl: StrategyTemplate = {
      name: 'rsi_test',
      version: '1.0.0',
      nodes: [
        { id: 'rsi_node', type: 'indicator', config: { indicator: 'RSI', params: { period: 14 } } },
        { id: 'cond', type: 'condition', config: { operator: 'lt', threshold: 30 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.8 } },
      ],
      edges: [
        { from: 'rsi_node', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    // Steep decline -> RSI should be very low
    const candles: Candle[] = [];
    let price = 200;
    for (let i = 0; i < 30; i++) {
      price -= 3;
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', price);
    expect(result.signal).toBe('BUY');
  });

  it('RSI indicator node produces correct values for overbought', async () => {
    const tmpl: StrategyTemplate = {
      name: 'rsi_test_sell',
      version: '1.0.0',
      nodes: [
        { id: 'rsi_node', type: 'indicator', config: { indicator: 'RSI', params: { period: 14 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gt', threshold: 70 } },
        { id: 'sig', type: 'signal', config: { action: 'SELL', strength: 0.8 } },
      ],
      edges: [
        { from: 'rsi_node', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    // Steep rise -> RSI should be very high
    const candles: Candle[] = [];
    let price = 100;
    for (let i = 0; i < 30; i++) {
      price += 3;
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', price);
    expect(result.signal).toBe('SELL');
  });

  it('MACD indicator node does not crash and produces a value', async () => {
    const tmpl: StrategyTemplate = {
      name: 'macd_test',
      version: '1.0.0',
      nodes: [
        { id: 'macd_node', type: 'indicator', config: { indicator: 'MACD', params: { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gt', threshold: 0 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.5 } },
      ],
      edges: [
        { from: 'macd_node', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    // MACD on ascending data should be > 0 eventually
    const candles = makeAscendingCandles(50, 100, 1);
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 150);
    // MACD of ascending series should produce a MACD object, checking no crash
    expect(result.signal).toBeDefined();
    expect(['BUY', 'HOLD']).toContain(result.signal);
  });

  it('ATR indicator node produces a value', async () => {
    const tmpl: StrategyTemplate = {
      name: 'atr_test',
      version: '1.0.0',
      nodes: [
        { id: 'atr_node', type: 'indicator', config: { indicator: 'ATR', params: { period: 14 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gt', threshold: 0 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.5 } },
      ],
      edges: [
        { from: 'atr_node', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    const candles = makeAscendingCandles(30, 100, 2);
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 160);
    // ATR should be > 0 for non-flat candles
    expect(result.signal).toBe('BUY');
  });

  it('BollingerBands indicator node correctly checks upper/lower', async () => {
    const tmpl: StrategyTemplate = {
      name: 'bb_test',
      version: '1.0.0',
      nodes: [
        { id: 'bb', type: 'indicator', config: { indicator: 'BollingerBands', params: { period: 20, stdDev: 2 } } },
        { id: 'above', type: 'condition', config: { operator: 'gt' } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.7 } },
      ],
      edges: [
        { from: 'bb', to: 'above' },
        { from: 'above', to: 'sig' },
      ],
    };

    // Flat candles at 100, then current price way above -> should trigger BUY
    const candles = makeFlatCandles(25, 100);
    const strategy = createStrategyFromTemplate(tmpl);

    // Price at 100 should be within bands (HOLD)
    const resultHold = await strategy.analyze(candles, 'TEST', 100);
    expect(resultHold.signal).toBe('HOLD');

    // Price way above upper band
    const resultBuy = await strategy.analyze(candles, 'TEST', 200);
    expect(resultBuy.signal).toBe('BUY');
  });
});

describe('Edge cases and advanced behavior', () => {
  it('should handle a template with only a signal node (no conditions met = HOLD)', async () => {
    const tmpl: StrategyTemplate = {
      name: 'bare_signal',
      version: '1.0.0',
      nodes: [
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 1.0 } },
      ],
      edges: [],
    };
    const strategy = createStrategyFromTemplate(tmpl);
    const candles = makeFlatCandles(10);
    const result = await strategy.analyze(candles, 'TEST', 100);
    // Signal has no input conditions -> inputs.length === 0 -> not all true -> HOLD
    expect(result.signal).toBe('HOLD');
  });

  it('should use default strength of 0.7 when not specified', async () => {
    const tmpl: StrategyTemplate = {
      name: 'default_strength',
      version: '1.0.0',
      nodes: [
        { id: 'rsi_node', type: 'indicator', config: { indicator: 'RSI', params: { period: 14 } } },
        { id: 'cond', type: 'condition', config: { operator: 'lt', threshold: 30 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY' } },
      ],
      edges: [
        { from: 'rsi_node', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    const candles: Candle[] = [];
    let price = 200;
    for (let i = 0; i < 30; i++) {
      price -= 3;
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', price);
    expect(result.signal).toBe('BUY');
    expect(result.strength).toBe(0.7);
  });

  it('should handle gte and lte operators', async () => {
    const tmplGte: StrategyTemplate = {
      name: 'gte_test',
      version: '1.0.0',
      nodes: [
        { id: 'sma', type: 'indicator', config: { indicator: 'SMA', params: { period: 5 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gte', threshold: 100 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.5 } },
      ],
      edges: [
        { from: 'sma', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    const candles = makeFlatCandles(10, 100);
    const strategyGte = createStrategyFromTemplate(tmplGte);
    const resultGte = await strategyGte.analyze(candles, 'TEST', 100);
    // SMA(5) of flat 100 = 100, 100 >= 100 = true
    expect(resultGte.signal).toBe('BUY');

    // Now test lte
    const tmplLte: StrategyTemplate = {
      name: 'lte_test',
      version: '1.0.0',
      nodes: [
        { id: 'sma', type: 'indicator', config: { indicator: 'SMA', params: { period: 5 } } },
        { id: 'cond', type: 'condition', config: { operator: 'lte', threshold: 100 } },
        { id: 'sig', type: 'signal', config: { action: 'SELL', strength: 0.5 } },
      ],
      edges: [
        { from: 'sma', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };
    const strategyLte = createStrategyFromTemplate(tmplLte);
    const resultLte = await strategyLte.analyze(candles, 'TEST', 100);
    expect(resultLte.signal).toBe('SELL');
  });

  it('should use the first triggered signal when multiple could trigger', async () => {
    // Both conditions true — first signal in node order wins
    const tmpl: StrategyTemplate = {
      name: 'multi_signal',
      version: '1.0.0',
      nodes: [
        { id: 'sma', type: 'indicator', config: { indicator: 'SMA', params: { period: 5 } } },
        { id: 'cond1', type: 'condition', config: { operator: 'gt', threshold: 50 } },
        { id: 'cond2', type: 'condition', config: { operator: 'lt', threshold: 200 } },
        { id: 'buy_sig', type: 'signal', config: { action: 'BUY', strength: 0.9 } },
        { id: 'sell_sig', type: 'signal', config: { action: 'SELL', strength: 0.6 } },
      ],
      edges: [
        { from: 'sma', to: 'cond1' },
        { from: 'sma', to: 'cond2' },
        { from: 'cond1', to: 'buy_sig' },
        { from: 'cond2', to: 'sell_sig' },
      ],
    };

    // SMA(5) of [96..100] = ~98, so both cond1 (98>50) and cond2 (98<200) are true
    const candles = makeAscendingCandles(10, 96, 1);
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 105);
    // Both signals could trigger; the first one processed in topological order should win
    // Since both conditions are true, the first signal node encountered wins
    expect(result.signal).toBe('BUY');
  });

  it('should handle condition nodes with no inputs gracefully', async () => {
    const tmpl: StrategyTemplate = {
      name: 'orphan_condition',
      version: '1.0.0',
      nodes: [
        { id: 'cond', type: 'condition', config: { operator: 'gt', threshold: 50 } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.5 } },
      ],
      edges: [
        { from: 'cond', to: 'sig' },
      ],
    };

    const candles = makeFlatCandles(10);
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 100);
    // Condition has no input -> outputs false -> signal not triggered -> HOLD
    expect(result.signal).toBe('HOLD');
  });

  it('should handle crossover conditions with insufficient data', async () => {
    const strategy = createStrategyFromTemplate(goldenCrossTemplate as StrategyTemplate);
    // Only 5 candles — not enough for SMA(30)
    const candles = makeFlatCandles(5);
    const result = await strategy.analyze(candles, 'BTC/USDT', 100);
    expect(result.signal).toBe('HOLD');
  });

  it('should correctly propagate timestamp and price in signals', async () => {
    const strategy = createStrategyFromTemplate(rsiDivergenceTemplate as StrategyTemplate);
    const candles: Candle[] = [];
    let price = 200;
    for (let i = 0; i < 30; i++) {
      price -= 3;
      candles.push(makeCandle(price, 1000000 + i * 60000));
    }
    const currentPrice = candles[candles.length - 1].close;
    const before = Date.now();
    const result = await strategy.analyze(candles, 'ETH/USDT', currentPrice);
    const after = Date.now();

    expect(result.price).toBe(currentPrice);
    expect(result.pair).toBe('ETH/USDT');
    expect(result.timestamp).toBeGreaterThanOrEqual(before);
    expect(result.timestamp).toBeLessThanOrEqual(after);
  });

  it('should handle two comparison inputs (no threshold)', async () => {
    // Test: SMA_short > SMA_long using 'gt' operator with two inputs
    const tmpl: StrategyTemplate = {
      name: 'two_input_compare',
      version: '1.0.0',
      nodes: [
        { id: 'sma_short', type: 'indicator', config: { indicator: 'SMA', params: { period: 5 } } },
        { id: 'sma_long', type: 'indicator', config: { indicator: 'SMA', params: { period: 20 } } },
        { id: 'cond', type: 'condition', config: { operator: 'gt' } },
        { id: 'sig', type: 'signal', config: { action: 'BUY', strength: 0.6 } },
      ],
      edges: [
        { from: 'sma_short', to: 'cond' },
        { from: 'sma_long', to: 'cond' },
        { from: 'cond', to: 'sig' },
      ],
    };

    // Ascending candles: short SMA will be above long SMA
    const candles = makeAscendingCandles(30, 100, 2);
    const strategy = createStrategyFromTemplate(tmpl);
    const result = await strategy.analyze(candles, 'TEST', 160);
    expect(result.signal).toBe('BUY');
  });
});
