import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrategyRegistry } from '../strategies/registry';
import { BaseStrategy } from '../strategies/base-strategy';
import { Candle, TradeSignal } from '../utils/types';

// Mock logger to avoid Winston initialization
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

class MockStrategy extends BaseStrategy {
  name = 'mock';
  async analyze(_candles: Candle[], pair: string, price: number): Promise<TradeSignal> {
    return this.createSignal('HOLD', 0.5, pair, price, 'test');
  }
  getMinCandlesRequired() { return 10; }
}

describe('StrategyRegistry', () => {
  let registry: StrategyRegistry;

  beforeEach(() => {
    registry = new StrategyRegistry();
  });

  it('registers and retrieves a strategy', () => {
    registry.register('mock', () => new MockStrategy());
    const strategy = registry.get('mock');
    expect(strategy.name).toBe('mock');
  });

  it('returns cached instance on repeated get()', () => {
    registry.register('mock', () => new MockStrategy());
    const a = registry.get('mock');
    const b = registry.get('mock');
    expect(a).toBe(b);
  });

  it('throws on unknown strategy', () => {
    expect(() => registry.get('nonexistent')).toThrow('Unknown strategy: nonexistent');
  });

  it('list() returns all registered names', () => {
    registry.register('alpha', () => new MockStrategy());
    registry.register('beta', () => new MockStrategy());
    expect(registry.list()).toEqual(['alpha', 'beta']);
  });

  it('has() checks registration', () => {
    expect(registry.has('mock')).toBe(false);
    registry.register('mock', () => new MockStrategy());
    expect(registry.has('mock')).toBe(true);
  });

  it('reset() clears everything', () => {
    registry.register('mock', () => new MockStrategy());
    registry.get('mock'); // cache it
    registry.reset();
    expect(registry.has('mock')).toBe(false);
    expect(registry.list()).toEqual([]);
  });

  it('clearInstances() resets cache but keeps registrations', () => {
    let count = 0;
    registry.register('mock', () => {
      count++;
      return new MockStrategy();
    });
    registry.get('mock');
    expect(count).toBe(1);
    registry.clearInstances();
    registry.get('mock');
    expect(count).toBe(2);
  });
});
