import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Candle } from '../utils/types';

// Mock logger to avoid Winston initialization
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import {
  LPMarketMakingStrategy,
  LPConfig,
  LPPosition,
} from '../strategies/lp-market-making';
import { UniswapV3LPManager, LPPositionInfo } from '../dex/uniswap-v3-lp';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a candle with realistic OHLCV data around a base price. */
function makeCandle(
  close: number,
  timestamp?: number,
  opts?: { high?: number; low?: number; open?: number; volume?: number },
): Candle {
  return {
    timestamp: timestamp ?? Date.now(),
    open: opts?.open ?? close * 0.998,
    high: opts?.high ?? close * 1.01,
    low: opts?.low ?? close * 0.99,
    close,
    volume: opts?.volume ?? 1000,
  };
}

/** Generate a series of candles with some volatility around a base price. */
function generateCandles(
  basePrice: number,
  count: number,
  volatility: number = 0.02,
): Candle[] {
  const candles: Candle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i++) {
    const change = price * volatility * (Math.random() - 0.5) * 2;
    price += change;
    const high = price * (1 + volatility * 0.5);
    const low = price * (1 - volatility * 0.5);
    candles.push(
      makeCandle(price, Date.now() - (count - i) * 60000, {
        open: price - change * 0.5,
        high,
        low,
        volume: 500 + Math.random() * 1000,
      }),
    );
  }
  return candles;
}

/** Create a consistent set of candles with known ATR characteristics. */
function makeKnownATRCandles(count: number, basePrice: number, trueRange: number): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    candles.push({
      timestamp: Date.now() - (count - i) * 60000,
      open: basePrice,
      high: basePrice + trueRange / 2,
      low: basePrice - trueRange / 2,
      close: basePrice,
      volume: 1000,
    });
  }
  return candles;
}

// ---------------------------------------------------------------------------
// LPMarketMakingStrategy
// ---------------------------------------------------------------------------
describe('LPMarketMakingStrategy', () => {
  let strategy: LPMarketMakingStrategy;
  const pair = 'ETH/USDT';
  const currentPrice = 2000;

  beforeEach(() => {
    strategy = new LPMarketMakingStrategy();
  });

  // ---- Constructor & defaults ----

  describe('constructor and defaults', () => {
    it('has name lp_market_making', () => {
      expect(strategy.name).toBe('lp_market_making');
    });

    it('uses default config values when none provided', () => {
      expect(strategy).toBeDefined();
      expect(strategy.getMinCandlesRequired()).toBe(15); // default atrPeriod=14, +1
    });

    it('accepts custom config', () => {
      const custom = new LPMarketMakingStrategy({
        rangeMultiplier: 3.0,
        rebalanceThreshold: 0.9,
        minLiquidityUSD: 5000,
        harvestThreshold: 100,
        atrPeriod: 20,
      });
      expect(custom.getMinCandlesRequired()).toBe(21);
    });

    it('applies partial custom config with defaults for the rest', () => {
      const partial = new LPMarketMakingStrategy({ atrPeriod: 10 });
      expect(partial.getMinCandlesRequired()).toBe(11);
    });
  });

  // ---- getMinCandlesRequired ----

  describe('getMinCandlesRequired', () => {
    it('returns atrPeriod + 1 for default config', () => {
      expect(strategy.getMinCandlesRequired()).toBe(15);
    });

    it('returns atrPeriod + 1 for custom atrPeriod', () => {
      const s = new LPMarketMakingStrategy({ atrPeriod: 7 });
      expect(s.getMinCandlesRequired()).toBe(8);
    });
  });

  // ---- calculateRange ----

  describe('calculateRange', () => {
    it('returns a range centered around currentPrice', () => {
      const candles = makeKnownATRCandles(20, 2000, 40); // TR=40
      const range = strategy.calculateRange(candles, 2000);
      expect(range.lower).toBeLessThan(2000);
      expect(range.upper).toBeGreaterThan(2000);
    });

    it('range width depends on ATR and multiplier', () => {
      // Known ATR: each candle has TR = 40, so ATR = 40
      // rangeMultiplier = 2.0, so total range = ATR * 2.0 = 80
      const candles = makeKnownATRCandles(20, 2000, 40);
      const range = strategy.calculateRange(candles, 2000);
      const width = range.upper - range.lower;
      expect(width).toBeCloseTo(80, 0);
    });

    it('wider range for more volatile market', () => {
      const calm = makeKnownATRCandles(20, 2000, 20);
      const volatile = makeKnownATRCandles(20, 2000, 100);

      const calmRange = strategy.calculateRange(calm, 2000);
      const volatileRange = strategy.calculateRange(volatile, 2000);

      const calmWidth = calmRange.upper - calmRange.lower;
      const volatileWidth = volatileRange.upper - volatileRange.lower;
      expect(volatileWidth).toBeGreaterThan(calmWidth);
    });

    it('larger multiplier produces wider range', () => {
      const candles = makeKnownATRCandles(20, 2000, 40);
      const narrow = new LPMarketMakingStrategy({ rangeMultiplier: 1.0 });
      const wide = new LPMarketMakingStrategy({ rangeMultiplier: 4.0 });

      const narrowRange = narrow.calculateRange(candles, 2000);
      const wideRange = wide.calculateRange(candles, 2000);

      const narrowWidth = narrowRange.upper - narrowRange.lower;
      const wideWidth = wideRange.upper - wideRange.lower;
      expect(wideWidth).toBeGreaterThan(narrowWidth);
    });
  });

  // ---- needsRebalance ----

  describe('needsRebalance', () => {
    it('returns false when price is at center of range', () => {
      const position: LPPosition = {
        pair,
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2000,
        liquidity: 10000,
        feesAccruedUSD: 10,
        impermanentLossPercent: 0.5,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      };
      expect(strategy.needsRebalance(position)).toBe(false);
    });

    it('returns true when price is near upper edge', () => {
      const position: LPPosition = {
        pair,
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2090, // very close to upper
        liquidity: 10000,
        feesAccruedUSD: 10,
        impermanentLossPercent: 1,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      };
      expect(strategy.needsRebalance(position)).toBe(true);
    });

    it('returns true when price is near lower edge', () => {
      const position: LPPosition = {
        pair,
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 1910, // very close to lower
        liquidity: 10000,
        feesAccruedUSD: 10,
        impermanentLossPercent: 1,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      };
      expect(strategy.needsRebalance(position)).toBe(true);
    });

    it('returns false when price is slightly off center but within threshold', () => {
      const position: LPPosition = {
        pair,
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2050, // slightly off center
        liquidity: 10000,
        feesAccruedUSD: 10,
        impermanentLossPercent: 0.3,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      };
      // range=200, threshold = 200*0.8/2 = 80, distance from center = 50 < 80
      expect(strategy.needsRebalance(position)).toBe(false);
    });
  });

  // ---- calculateImpermanentLoss ----

  describe('calculateImpermanentLoss', () => {
    it('returns 0 when price is unchanged', () => {
      const il = strategy.calculateImpermanentLoss(2000, 2000);
      expect(il).toBeCloseTo(0, 5);
    });

    it('returns positive value when price moves up', () => {
      const il = strategy.calculateImpermanentLoss(2000, 3000);
      expect(il).toBeGreaterThan(0);
    });

    it('returns positive value when price moves down', () => {
      const il = strategy.calculateImpermanentLoss(2000, 1000);
      expect(il).toBeGreaterThan(0);
    });

    it('IL increases with larger price movement', () => {
      const smallMove = strategy.calculateImpermanentLoss(2000, 2200);
      const largeMove = strategy.calculateImpermanentLoss(2000, 3000);
      expect(largeMove).toBeGreaterThan(smallMove);
    });

    it('returns 0 for zero entry price', () => {
      expect(strategy.calculateImpermanentLoss(0, 2000)).toBe(0);
    });

    it('IL for 2x price change is approximately 5.72%', () => {
      // Known: IL at 2x price ratio ~ 5.72%
      const il = strategy.calculateImpermanentLoss(1000, 2000);
      expect(il).toBeCloseTo(5.72, 0);
    });
  });

  // ---- setPosition / getPositions / removePosition ----

  describe('position management', () => {
    const pos: Omit<LPPosition, 'pair'> = {
      lowerPrice: 1900,
      upperPrice: 2100,
      currentPrice: 2000,
      liquidity: 10000,
      feesAccruedUSD: 10,
      impermanentLossPercent: 0.5,
      entryPrice: 2000,
      tickLower: -100,
      tickUpper: 100,
    };

    it('setPosition adds a new position', () => {
      strategy.setPosition(pair, pos);
      expect(strategy.getPositions()).toHaveLength(1);
      expect(strategy.getPositions()[0].pair).toBe(pair);
    });

    it('setPosition updates an existing position', () => {
      strategy.setPosition(pair, pos);
      strategy.setPosition(pair, { ...pos, currentPrice: 2050 });
      expect(strategy.getPositions()).toHaveLength(1);
      expect(strategy.getPositions()[0].currentPrice).toBe(2050);
    });

    it('getPositions returns all tracked positions', () => {
      strategy.setPosition('ETH/USDT', pos);
      strategy.setPosition('BTC/USDT', { ...pos, lowerPrice: 55000, upperPrice: 65000 });
      expect(strategy.getPositions()).toHaveLength(2);
    });

    it('removePosition removes an existing position', () => {
      strategy.setPosition(pair, pos);
      const removed = strategy.removePosition(pair);
      expect(removed).toBe(true);
      expect(strategy.getPositions()).toHaveLength(0);
    });

    it('removePosition returns false for non-existent pair', () => {
      expect(strategy.removePosition('FAKE/PAIR')).toBe(false);
    });
  });

  // ---- analyze ----

  describe('analyze', () => {
    const candles = makeKnownATRCandles(20, 2000, 40);

    it('returns open_lp signal when no position exists', async () => {
      const signal = await strategy.analyze(candles, pair, currentPrice);
      expect(signal.signal).toBe('BUY');
      expect(signal.metadata?.action).toBe('open_lp');
      expect(signal.metadata?.lower).toBeDefined();
      expect(signal.metadata?.upper).toBeDefined();
      expect(signal.metadata!.lower).toBeLessThan(currentPrice);
      expect(signal.metadata!.upper).toBeGreaterThan(currentPrice);
    });

    it('returns rebalance_lp when price has drifted near edge', async () => {
      strategy.setPosition(pair, {
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2095, // near upper edge
        liquidity: 10000,
        feesAccruedUSD: 10,
        impermanentLossPercent: 1,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      });

      const signal = await strategy.analyze(candles, pair, 2095);
      expect(signal.signal).toBe('BUY');
      expect(signal.metadata?.action).toBe('rebalance_lp');
      expect(signal.metadata?.lower).toBeDefined();
      expect(signal.metadata?.upper).toBeDefined();
    });

    it('returns harvest_fees when fees exceed threshold', async () => {
      strategy.setPosition(pair, {
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2000,
        liquidity: 10000,
        feesAccruedUSD: 75, // > 50 default threshold
        impermanentLossPercent: 0.5,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      });

      const signal = await strategy.analyze(candles, pair, currentPrice);
      expect(signal.signal).toBe('BUY');
      expect(signal.metadata?.action).toBe('harvest_fees');
    });

    it('returns HOLD when position is healthy', async () => {
      strategy.setPosition(pair, {
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2000,
        liquidity: 10000,
        feesAccruedUSD: 10, // below threshold
        impermanentLossPercent: 0.1,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      });

      const signal = await strategy.analyze(candles, pair, currentPrice);
      expect(signal.signal).toBe('HOLD');
    });

    it('signal contains correct strategy name', async () => {
      const signal = await strategy.analyze(candles, pair, currentPrice);
      expect(signal.strategy).toBe('lp_market_making');
    });

    it('signal contains correct pair', async () => {
      const signal = await strategy.analyze(candles, pair, currentPrice);
      expect(signal.pair).toBe(pair);
    });

    it('rebalance takes priority over harvest when both conditions met', async () => {
      strategy.setPosition(pair, {
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2095, // near edge
        liquidity: 10000,
        feesAccruedUSD: 75, // above threshold
        impermanentLossPercent: 2,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      });

      const signal = await strategy.analyze(candles, pair, 2095);
      // Rebalance is checked before harvest, so it takes priority
      expect(signal.metadata?.action).toBe('rebalance_lp');
    });

    it('uses custom harvest threshold', async () => {
      const s = new LPMarketMakingStrategy({ harvestThreshold: 100 });
      s.setPosition(pair, {
        lowerPrice: 1900,
        upperPrice: 2100,
        currentPrice: 2000,
        liquidity: 10000,
        feesAccruedUSD: 75, // above default 50, below custom 100
        impermanentLossPercent: 0.5,
        entryPrice: 2000,
        tickLower: -100,
        tickUpper: 100,
      });

      const signal = await s.analyze(candles, pair, currentPrice);
      expect(signal.signal).toBe('HOLD'); // fees not above custom threshold
    });
  });
});

// ---------------------------------------------------------------------------
// UniswapV3LPManager
// ---------------------------------------------------------------------------
describe('UniswapV3LPManager', () => {
  let manager: UniswapV3LPManager;

  beforeEach(() => {
    manager = new UniswapV3LPManager();
  });

  // ---- Constructor ----

  describe('constructor', () => {
    it('uses default NonfungiblePositionManager address', () => {
      expect(manager.getPositionManagerAddress()).toBe(
        '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
      );
    });

    it('accepts custom position manager address', () => {
      const custom = new UniswapV3LPManager('0x1234567890abcdef1234567890abcdef12345678');
      expect(custom.getPositionManagerAddress()).toBe(
        '0x1234567890abcdef1234567890abcdef12345678',
      );
    });
  });

  // ---- priceToTick / tickToPrice ----

  describe('priceToTick', () => {
    it('converts price to tick and respects tick spacing', () => {
      const tick = manager.priceToTick(1.0, 60);
      expect(tick).toBe(0); // log(1) = 0
    });

    it('returns positive tick for price > 1', () => {
      const tick = manager.priceToTick(2.0, 1);
      expect(tick).toBeGreaterThan(0);
    });

    it('returns negative tick for price < 1', () => {
      const tick = manager.priceToTick(0.5, 1);
      expect(tick).toBeLessThan(0);
    });

    it('tick is aligned to tick spacing', () => {
      const tick = manager.priceToTick(1500, 60);
      expect(tick % 60).toBe(0);
    });

    it('tick is aligned to tick spacing of 10', () => {
      const tick = manager.priceToTick(1500, 10);
      expect(tick % 10).toBe(0);
    });
  });

  describe('tickToPrice', () => {
    it('returns 1 for tick 0', () => {
      expect(manager.tickToPrice(0)).toBeCloseTo(1.0, 5);
    });

    it('returns correct price for known tick', () => {
      // tick 6932 ~ price ~2.0 (ln(2)/ln(1.0001) ~ 6931.47)
      const price = manager.tickToPrice(6932);
      expect(price).toBeCloseTo(2.0, 1);
    });

    it('price > 1 for positive tick', () => {
      expect(manager.tickToPrice(100)).toBeGreaterThan(1);
    });

    it('price < 1 for negative tick', () => {
      expect(manager.tickToPrice(-100)).toBeLessThan(1);
    });
  });

  describe('priceToTick / tickToPrice roundtrip', () => {
    it('roundtrips approximately for price = 1500', () => {
      const tick = manager.priceToTick(1500, 1);
      const recovered = manager.tickToPrice(tick);
      // With tick spacing of 1, should be very close
      expect(recovered).toBeCloseTo(1500, -1);
    });

    it('roundtrips approximately for price = 0.001', () => {
      const tick = manager.priceToTick(0.001, 1);
      const recovered = manager.tickToPrice(tick);
      expect(recovered).toBeCloseTo(0.001, 3);
    });
  });

  // ---- encodeMintParams ----

  describe('encodeMintParams', () => {
    it('returns valid structure with to and data fields', () => {
      const result = manager.encodeMintParams({
        token0: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        token1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        fee: 3000,
        tickLower: -887220,
        tickUpper: 887220,
        amount0Desired: '1000000000',
        amount1Desired: '500000000000000000',
        amount0Min: '0',
        amount1Min: '0',
        recipient: '0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF',
        deadline: Math.floor(Date.now() / 1000) + 3600,
      });

      expect(result.to).toBe('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
      expect(result.data).toMatch(/^0x[0-9a-f]+$/);
    });

    it('encoded data contains mint method', () => {
      const result = manager.encodeMintParams({
        token0: '0xToken0',
        token1: '0xToken1',
        fee: 500,
        tickLower: -100,
        tickUpper: 100,
        amount0Desired: '1000',
        amount1Desired: '2000',
        amount0Min: '0',
        amount1Min: '0',
        recipient: '0xRecipient',
        deadline: 9999999,
      });

      const hex = result.data.slice(2);
      const decoded = JSON.parse(Buffer.from(hex, 'hex').toString());
      expect(decoded.method).toBe('mint');
      expect(decoded.params.token0).toBe('0xToken0');
      expect(decoded.params.fee).toBe(500);
    });
  });

  // ---- encodeCollectParams ----

  describe('encodeCollectParams', () => {
    it('returns valid structure', () => {
      const result = manager.encodeCollectParams({
        tokenId: 12345,
        recipient: '0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF',
      });

      expect(result.to).toBe('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
      expect(result.data).toMatch(/^0x[0-9a-f]+$/);
    });

    it('encoded data contains collect method and tokenId', () => {
      const result = manager.encodeCollectParams({
        tokenId: 42,
        recipient: '0xRecipient',
      });

      const hex = result.data.slice(2);
      const decoded = JSON.parse(Buffer.from(hex, 'hex').toString());
      expect(decoded.method).toBe('collect');
      expect(decoded.params.tokenId).toBe(42);
      expect(decoded.params.recipient).toBe('0xRecipient');
    });

    it('includes max uint128 values for amount fields', () => {
      const result = manager.encodeCollectParams({
        tokenId: 1,
        recipient: '0xRecipient',
      });

      const hex = result.data.slice(2);
      const decoded = JSON.parse(Buffer.from(hex, 'hex').toString());
      expect(decoded.params.amount0Max).toBe('340282366920938463463374607431768211455');
      expect(decoded.params.amount1Max).toBe('340282366920938463463374607431768211455');
    });
  });

  // ---- encodeRemoveLiquidityParams ----

  describe('encodeRemoveLiquidityParams', () => {
    it('returns valid structure', () => {
      const result = manager.encodeRemoveLiquidityParams({
        tokenId: 99,
        liquidity: '50000000000000000',
        amount0Min: '0',
        amount1Min: '0',
        deadline: Math.floor(Date.now() / 1000) + 3600,
      });

      expect(result.to).toBe('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
      expect(result.data).toMatch(/^0x[0-9a-f]+$/);
    });

    it('encoded data contains decreaseLiquidity method', () => {
      const result = manager.encodeRemoveLiquidityParams({
        tokenId: 7,
        liquidity: '100',
        amount0Min: '10',
        amount1Min: '20',
        deadline: 9999999,
      });

      const hex = result.data.slice(2);
      const decoded = JSON.parse(Buffer.from(hex, 'hex').toString());
      expect(decoded.method).toBe('decreaseLiquidity');
      expect(decoded.params.tokenId).toBe(7);
      expect(decoded.params.liquidity).toBe('100');
      expect(decoded.params.amount0Min).toBe('10');
      expect(decoded.params.amount1Min).toBe('20');
    });
  });

  // ---- calculateTickRange ----

  describe('calculateTickRange', () => {
    it('returns ticks aligned to tick spacing', () => {
      const result = manager.calculateTickRange(1500, 2500, 60);
      expect(result.tickLower % 60).toBe(0);
      expect(result.tickUpper % 60).toBe(0);
    });

    it('lower tick is less than upper tick for valid range', () => {
      const result = manager.calculateTickRange(1000, 3000, 60);
      expect(result.tickLower).toBeLessThan(result.tickUpper);
    });

    it('uses default tick spacing of 60', () => {
      const result = manager.calculateTickRange(1000, 3000);
      expect(result.tickLower % 60).toBe(0);
      expect(result.tickUpper % 60).toBe(0);
    });

    it('symmetric prices around 1.0 produce symmetric ticks', () => {
      const result = manager.calculateTickRange(0.5, 2.0, 1);
      // tick for 0.5 ~ -6931, tick for 2.0 ~ 6931
      // They should be approximately symmetric around 0
      expect(Math.abs(result.tickLower + result.tickUpper)).toBeLessThan(5);
    });
  });

  // ---- getPositionManagerAddress ----

  describe('getPositionManagerAddress', () => {
    it('returns the configured address', () => {
      const addr = '0xCustomAddress';
      const m = new UniswapV3LPManager(addr);
      expect(m.getPositionManagerAddress()).toBe(addr);
    });
  });
});
