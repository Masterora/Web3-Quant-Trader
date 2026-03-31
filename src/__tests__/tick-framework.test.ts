import { describe, it, expect, beforeEach } from 'vitest';
import { TickFramework } from '../strategies/tick-framework';
import type { Tick, OrderBookSnapshot } from '../strategies/tick-framework';

describe('TickFramework', () => {
  let fw: TickFramework;

  beforeEach(() => {
    fw = new TickFramework();
  });

  describe('addTick / getTickCount', () => {
    it('adds ticks and reports count', () => {
      expect(fw.getTickCount()).toBe(0);

      fw.addTick({ price: 100, volume: 10, timestamp: 1, side: 'buy' });
      expect(fw.getTickCount()).toBe(1);

      fw.addTick({ price: 101, volume: 5, timestamp: 2, side: 'sell' });
      expect(fw.getTickCount()).toBe(2);
    });
  });

  describe('tick window trimming', () => {
    it('keeps only tickWindowSize ticks (default 100)', () => {
      for (let i = 0; i < 120; i++) {
        fw.addTick({ price: 100, volume: 1, timestamp: i, side: 'buy' });
      }
      expect(fw.getTickCount()).toBe(100);
    });

    it('respects custom tickWindowSize', () => {
      const small = new TickFramework({ tickWindowSize: 10 });
      for (let i = 0; i < 20; i++) {
        small.addTick({ price: 100, volume: 1, timestamp: i, side: 'buy' });
      }
      expect(small.getTickCount()).toBe(10);
    });
  });

  describe('getOrderBookImbalance', () => {
    it('returns 0 when no order book', () => {
      expect(fw.getOrderBookImbalance()).toBe(0);
    });

    it('returns 0 when both sides empty', () => {
      fw.updateOrderBook({ bids: [], asks: [], timestamp: 1 });
      expect(fw.getOrderBookImbalance()).toBe(0);
    });

    it('returns positive when bids > asks', () => {
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 50 }, { price: 99, quantity: 30 }],
        asks: [{ price: 101, quantity: 10 }],
        timestamp: 1,
      });
      // bidVol=80, askVol=10 => (80-10)/(80+10) = 70/90 ~= 0.778
      const imb = fw.getOrderBookImbalance();
      expect(imb).toBeGreaterThan(0);
      expect(imb).toBeCloseTo(70 / 90, 5);
    });

    it('returns negative when asks > bids', () => {
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 10 }],
        asks: [{ price: 101, quantity: 50 }, { price: 102, quantity: 30 }],
        timestamp: 1,
      });
      // bidVol=10, askVol=80 => (10-80)/(10+80) = -70/90 ~= -0.778
      const imb = fw.getOrderBookImbalance();
      expect(imb).toBeLessThan(0);
      expect(imb).toBeCloseTo(-70 / 90, 5);
    });

    it('returns 0 when bids equal asks', () => {
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 50 }],
        asks: [{ price: 101, quantity: 50 }],
        timestamp: 1,
      });
      expect(fw.getOrderBookImbalance()).toBe(0);
    });
  });

  describe('getTradeFlowImbalance', () => {
    it('returns 0 when no ticks', () => {
      expect(fw.getTradeFlowImbalance()).toBe(0);
    });

    it('returns positive when more buy volume', () => {
      fw.addTick({ price: 100, volume: 80, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 100, volume: 20, timestamp: 2, side: 'sell' });
      // (80-20)/(80+20) = 0.6
      expect(fw.getTradeFlowImbalance()).toBeCloseTo(0.6, 5);
    });

    it('returns negative when more sell volume', () => {
      fw.addTick({ price: 100, volume: 20, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 100, volume: 80, timestamp: 2, side: 'sell' });
      // (20-80)/(20+80) = -0.6
      expect(fw.getTradeFlowImbalance()).toBeCloseTo(-0.6, 5);
    });

    it('returns 0 when buy and sell volume equal', () => {
      fw.addTick({ price: 100, volume: 50, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 100, volume: 50, timestamp: 2, side: 'sell' });
      expect(fw.getTradeFlowImbalance()).toBe(0);
    });

    it('returns 1 when all ticks are buys', () => {
      fw.addTick({ price: 100, volume: 50, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 101, volume: 30, timestamp: 2, side: 'buy' });
      expect(fw.getTradeFlowImbalance()).toBe(1);
    });

    it('returns -1 when all ticks are sells', () => {
      fw.addTick({ price: 100, volume: 50, timestamp: 1, side: 'sell' });
      fw.addTick({ price: 99, volume: 30, timestamp: 2, side: 'sell' });
      expect(fw.getTradeFlowImbalance()).toBe(-1);
    });
  });

  describe('hasVolumeSpike', () => {
    it('returns false with insufficient data (< 20 ticks)', () => {
      for (let i = 0; i < 15; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      expect(fw.hasVolumeSpike()).toBe(false);
    });

    it('returns false when volume is steady', () => {
      for (let i = 0; i < 30; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      // recentVol/avgVol = 10/10 = 1, not >= 3.0
      expect(fw.hasVolumeSpike()).toBe(false);
    });

    it('detects when recent volume >> average', () => {
      // 25 ticks with low volume
      for (let i = 0; i < 25; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      // 5 ticks with high volume (last 5)
      for (let i = 25; i < 30; i++) {
        fw.addTick({ price: 100, volume: 100, timestamp: i, side: 'buy' });
      }
      // recentVol (last 5) = 100, avgVol (first 25) = 10
      // 100/10 = 10 >= 3.0 -> true
      expect(fw.hasVolumeSpike()).toBe(true);
    });

    it('returns false when spike multiplier not reached', () => {
      // 25 ticks with normal volume
      for (let i = 0; i < 25; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      // 5 ticks with slightly elevated volume
      for (let i = 25; i < 30; i++) {
        fw.addTick({ price: 100, volume: 20, timestamp: i, side: 'buy' });
      }
      // 20/10 = 2.0 < 3.0 -> false
      expect(fw.hasVolumeSpike()).toBe(false);
    });

    it('respects custom volumeSpikeMultiplier', () => {
      const custom = new TickFramework({ volumeSpikeMultiplier: 2.0 });
      for (let i = 0; i < 25; i++) {
        custom.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      for (let i = 25; i < 30; i++) {
        custom.addTick({ price: 100, volume: 25, timestamp: i, side: 'buy' });
      }
      // 25/10 = 2.5 >= 2.0 -> true
      expect(custom.hasVolumeSpike()).toBe(true);
    });

    it('returns false when average volume is 0', () => {
      // 25 ticks with 0 volume, 5 with some volume
      for (let i = 0; i < 25; i++) {
        fw.addTick({ price: 100, volume: 0, timestamp: i, side: 'buy' });
      }
      for (let i = 25; i < 30; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      // avgVol = 0 -> returns false
      expect(fw.hasVolumeSpike()).toBe(false);
    });
  });

  describe('analyze', () => {
    it('returns HOLD when no data', () => {
      const signal = fw.analyze();
      expect(signal.signal).toBe('HOLD');
      expect(signal.strength).toBe(0);
      expect(signal.reason).toBe('No significant imbalance');
    });

    it('returns HOLD when imbalances are small', () => {
      // Balanced order book
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 50 }],
        asks: [{ price: 101, quantity: 50 }],
        timestamp: 1,
      });
      // Balanced ticks
      fw.addTick({ price: 100, volume: 50, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 100, volume: 50, timestamp: 2, side: 'sell' });

      const signal = fw.analyze();
      expect(signal.signal).toBe('HOLD');
    });

    it('returns BUY on buy pressure', () => {
      // Heavy buy-side order book
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 100 }],
        asks: [{ price: 101, quantity: 10 }],
        timestamp: 1,
      });
      // Heavy buy flow
      fw.addTick({ price: 100, volume: 90, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 100, volume: 10, timestamp: 2, side: 'sell' });

      const signal = fw.analyze();
      expect(signal.signal).toBe('BUY');
      expect(signal.strength).toBeGreaterThan(0);
      expect(signal.reason).toContain('Buy pressure');
      expect(signal.reason).toContain('OB=');
      expect(signal.reason).toContain('flow=');
    });

    it('returns SELL on sell pressure', () => {
      // Heavy sell-side order book
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 10 }],
        asks: [{ price: 101, quantity: 100 }],
        timestamp: 1,
      });
      // Heavy sell flow
      fw.addTick({ price: 100, volume: 10, timestamp: 1, side: 'buy' });
      fw.addTick({ price: 100, volume: 90, timestamp: 2, side: 'sell' });

      const signal = fw.analyze();
      expect(signal.signal).toBe('SELL');
      expect(signal.strength).toBeGreaterThan(0);
      expect(signal.reason).toContain('Sell pressure');
    });

    it('volume spike amplifies signal', () => {
      // Set up order book imbalance + flow imbalance
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 80 }],
        asks: [{ price: 101, quantity: 20 }],
        timestamp: 1,
      });

      // 25 ticks with low volume buys
      for (let i = 0; i < 25; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'buy' });
      }
      // 5 ticks with high volume buys (spike)
      for (let i = 25; i < 30; i++) {
        fw.addTick({ price: 100, volume: 100, timestamp: i, side: 'buy' });
      }

      const signal = fw.analyze();
      // All buys + order book buy side heavy => BUY signal
      expect(signal.signal).toBe('BUY');
      expect(signal.reason).toContain('SPIKE');
    });

    it('volume spike amplifies SELL signal', () => {
      // Set up sell-heavy order book
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 20 }],
        asks: [{ price: 101, quantity: 80 }],
        timestamp: 1,
      });

      // 25 ticks with low volume sells
      for (let i = 0; i < 25; i++) {
        fw.addTick({ price: 100, volume: 10, timestamp: i, side: 'sell' });
      }
      // 5 ticks with high volume sells (spike)
      for (let i = 25; i < 30; i++) {
        fw.addTick({ price: 100, volume: 100, timestamp: i, side: 'sell' });
      }

      const signal = fw.analyze();
      expect(signal.signal).toBe('SELL');
      expect(signal.reason).toContain('SPIKE');
    });

    it('signal strength is clamped to [0, 1]', () => {
      // Extreme imbalance
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 1000 }],
        asks: [{ price: 101, quantity: 1 }],
        timestamp: 1,
      });
      fw.addTick({ price: 100, volume: 1000, timestamp: 1, side: 'buy' });

      const signal = fw.analyze();
      expect(signal.strength).toBeLessThanOrEqual(1);
      expect(signal.strength).toBeGreaterThanOrEqual(0);
    });

    it('includes timestamp in signal', () => {
      const before = Date.now();
      const signal = fw.analyze();
      const after = Date.now();

      expect(signal.timestamp).toBeGreaterThanOrEqual(before);
      expect(signal.timestamp).toBeLessThanOrEqual(after);
    });
  });

  describe('clearTicks', () => {
    it('resets ticks and order book', () => {
      fw.addTick({ price: 100, volume: 10, timestamp: 1, side: 'buy' });
      fw.updateOrderBook({
        bids: [{ price: 100, quantity: 50 }],
        asks: [{ price: 101, quantity: 10 }],
        timestamp: 1,
      });

      expect(fw.getTickCount()).toBe(1);
      expect(fw.getOrderBookImbalance()).not.toBe(0);

      fw.clearTicks();

      expect(fw.getTickCount()).toBe(0);
      expect(fw.getOrderBookImbalance()).toBe(0);
      expect(fw.getTradeFlowImbalance()).toBe(0);
    });
  });

  describe('custom imbalance threshold', () => {
    it('uses custom imbalanceThreshold', () => {
      // Very low threshold: signals trigger easily
      const sensitive = new TickFramework({ imbalanceThreshold: 0.1 });

      // Small imbalance
      sensitive.updateOrderBook({
        bids: [{ price: 100, quantity: 55 }],
        asks: [{ price: 101, quantity: 45 }],
        timestamp: 1,
      });
      sensitive.addTick({ price: 100, volume: 55, timestamp: 1, side: 'buy' });
      sensitive.addTick({ price: 100, volume: 45, timestamp: 2, side: 'sell' });

      // OB imbalance = (55-45)/(55+45) = 0.1
      // Flow imbalance = (55-45)/(55+45) = 0.1
      // composite = 0.1*0.5 + 0.1*0.5 = 0.1
      // threshold*0.5 = 0.05 -> 0.1 > 0.05 => BUY
      const signal = sensitive.analyze();
      expect(signal.signal).toBe('BUY');
    });
  });
});
