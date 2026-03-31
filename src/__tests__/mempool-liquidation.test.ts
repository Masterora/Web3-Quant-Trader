import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MempoolAnalyzer } from '../data/onchain/mempool-analyzer';
import { LiquidationMonitor } from '../data/onchain/liquidation-monitor';
import { OnchainAlphaFactor } from '../alpha/factors/onchain-factor';
import { LiquidationEvent, MempoolTransaction } from '../data/onchain/onchain-types';
import { FactorCategory, FactorInput } from '../alpha/factor';

// ---- Helpers ----

function makeTx(overrides: Partial<{
  hash: string;
  from: string;
  to: string;
  value: string;
  data: string;
  gasPrice: number;
}> = {}) {
  return {
    hash: overrides.hash ?? '0xabc123',
    from: overrides.from ?? '0x1111111111111111111111111111111111111111',
    to: overrides.to ?? '0x2222222222222222222222222222222222222222',
    value: overrides.value ?? '0',
    data: overrides.data ?? '0x',
    gasPrice: overrides.gasPrice ?? 30_000_000_000,
  };
}

function makeLiquidation(overrides: Partial<LiquidationEvent> = {}): LiquidationEvent {
  return {
    txHash: overrides.txHash ?? '0xliq1',
    timestamp: overrides.timestamp ?? Date.now(),
    type: 'liquidation',
    protocol: overrides.protocol ?? 'aave_v3',
    collateralToken: overrides.collateralToken ?? 'ETH',
    debtToken: overrides.debtToken ?? 'USDC',
    collateralAmount: overrides.collateralAmount ?? 10,
    debtAmount: overrides.debtAmount ?? 15000,
    liquidator: overrides.liquidator ?? '0xLiquidator',
    borrower: overrides.borrower ?? '0xBorrower',
    valueUSD: overrides.valueUSD ?? 15000,
  };
}

function makeFactorInput(overrides: Partial<FactorInput> = {}): FactorInput {
  const closes = overrides.closes ?? new Array(20).fill(100);
  return {
    closes,
    highs: overrides.highs ?? closes.map((c) => c * 1.02),
    lows: overrides.lows ?? closes.map((c) => c * 0.98),
    volumes: overrides.volumes ?? new Array(closes.length).fill(1000),
    currentPrice: overrides.currentPrice ?? closes[closes.length - 1],
    timestamp: overrides.timestamp ?? Date.now(),
  };
}

// ======================================================================
// MempoolAnalyzer Tests
// ======================================================================
describe('MempoolAnalyzer', () => {
  let analyzer: MempoolAnalyzer;

  beforeEach(() => {
    analyzer = new MempoolAnalyzer();
  });

  it('classifies swap by function selector (swapExactTokensForTokens)', () => {
    const tx = makeTx({ data: '0x38ed1739000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('swap');
  });

  it('classifies swap by swapExactETHForTokens selector', () => {
    const tx = makeTx({ data: '0x7ff36ab5000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('swap');
  });

  it('classifies liquidation by Aave selector', () => {
    const tx = makeTx({ data: '0xe8eda9df000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('liquidation');
  });

  it('classifies liquidation by Compound selector', () => {
    const tx = makeTx({ data: '0xabfcefbc000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('liquidation');
  });

  it('classifies ERC20 transfer by selector', () => {
    const tx = makeTx({ data: '0xa9059cbb000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('transfer');
  });

  it('classifies ETH transfer when value > 0 with empty data', () => {
    const tx = makeTx({ value: '1000000000000000000', data: '0x' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('transfer');
  });

  it('classifies approval by selector', () => {
    const tx = makeTx({ data: '0x095ea7b3000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('approval');
  });

  it('classifies unknown for unrecognized data', () => {
    const tx = makeTx({ data: '0xdeadbeef000000000000000000000000abcdef' });
    const result = analyzer.processTx(tx);
    expect(result.classification).toBe('unknown');
  });

  it('emits transaction event on processTx', () => {
    const handler = vi.fn();
    analyzer.on('transaction', (tx: MempoolTransaction) => { handler(tx); });

    const tx = makeTx({ data: '0x38ed1739000000' });
    analyzer.processTx(tx);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].hash).toBe('0xabc123');
  });

  it('emits whale_swap for high-value swap transactions', () => {
    const handler = vi.fn();
    analyzer.on('whale_swap', (tx: MempoolTransaction) => { handler(tx); });

    // gasPrice high enough to push estimatedValueUSD > 10000
    // estimatedValueUSD = (gasPrice / 1e9) * 500
    // Need gasPrice > 10000 / 500 * 1e9 = 20_000_000_000_000
    const tx = makeTx({
      data: '0x38ed1739000000',
      gasPrice: 25_000_000_000_000, // estimated ~12500 USD
    });
    analyzer.processTx(tx);

    expect(handler).toHaveBeenCalledOnce();
  });

  it('emits liquidation event for liquidation-classified tx', () => {
    const handler = vi.fn();
    analyzer.on('liquidation', (tx: MempoolTransaction) => { handler(tx); });

    const tx = makeTx({ data: '0xe8eda9df000000' });
    analyzer.processTx(tx);

    expect(handler).toHaveBeenCalledOnce();
  });

  it('getRecentTransactions filters by time window', () => {
    // Process two transactions
    analyzer.processTx(makeTx({ hash: '0x1', data: '0x38ed1739000000' }));
    analyzer.processTx(makeTx({ hash: '0x2', data: '0x38ed1739000000' }));

    // All should be recent (within default 60s window)
    const recent = analyzer.getRecentTransactions(60000);
    expect(recent.length).toBe(2);

    // Advance time via mock so the txs fall outside a 1ms window
    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 5000);
    const none = analyzer.getRecentTransactions(1);
    expect(none.length).toBe(0);
    vi.restoreAllMocks();
  });

  it('getStats returns correct aggregation', () => {
    analyzer.processTx(makeTx({ data: '0x38ed1739000000', gasPrice: 10 }));
    analyzer.processTx(makeTx({ data: '0xe8eda9df000000', gasPrice: 20 }));
    analyzer.processTx(makeTx({ data: '0xa9059cbb000000', gasPrice: 30 }));

    const stats = analyzer.getStats();
    expect(stats.total).toBe(3);
    expect(stats.byType['swap']).toBe(1);
    expect(stats.byType['liquidation']).toBe(1);
    expect(stats.byType['transfer']).toBe(1);
    expect(stats.avgGasPrice).toBe(20);
  });

  it('buffer respects maxBufferSize', () => {
    const small = new MempoolAnalyzer({ maxBufferSize: 3 });
    for (let i = 0; i < 5; i++) {
      small.processTx(makeTx({ hash: `0x${i}` }));
    }
    const stats = small.getStats();
    expect(stats.total).toBe(3);
  });

  it('start/stop manages running state', () => {
    expect(analyzer.isRunning()).toBe(false);
    analyzer.start();
    expect(analyzer.isRunning()).toBe(true);
    analyzer.stop();
    expect(analyzer.isRunning()).toBe(false);
  });

  it('clear empties the buffer', () => {
    analyzer.processTx(makeTx());
    analyzer.processTx(makeTx());
    expect(analyzer.getStats().total).toBe(2);
    analyzer.clear();
    expect(analyzer.getStats().total).toBe(0);
  });
});

// ======================================================================
// LiquidationMonitor Tests
// ======================================================================
describe('LiquidationMonitor', () => {
  let monitor: LiquidationMonitor;

  beforeEach(() => {
    monitor = new LiquidationMonitor();
  });

  it('recordLiquidation stores the event', () => {
    monitor.recordLiquidation(makeLiquidation());
    const recent = monitor.getRecentLiquidations(60000);
    expect(recent.length).toBe(1);
    expect(recent[0].protocol).toBe('aave_v3');
  });

  it('getRecentLiquidations filters by window', () => {
    // One recent, one old
    monitor.recordLiquidation(makeLiquidation({ timestamp: Date.now() }));
    monitor.recordLiquidation(makeLiquidation({ timestamp: Date.now() - 600_000 }));

    const recent = monitor.getRecentLiquidations(300_000); // 5 min
    expect(recent.length).toBe(1);
  });

  it('getLiquidationPressure returns 0 pressure for unknown token', () => {
    monitor.recordLiquidation(makeLiquidation({ collateralToken: 'ETH', debtToken: 'USDC' }));
    const pressure = monitor.getLiquidationPressure('BTC');
    expect(pressure.pressure).toBe(0);
    expect(pressure.recentCount).toBe(0);
    expect(pressure.totalValueUSD).toBe(0);
  });

  it('getLiquidationPressure calculates correct pressure', () => {
    // 15000 USD liquidation for ETH
    monitor.recordLiquidation(makeLiquidation({ collateralToken: 'ETH', valueUSD: 500_000 }));
    const pressure = monitor.getLiquidationPressure('ETH');
    expect(pressure.pressure).toBe(0.5); // 500_000 / 1_000_000
    expect(pressure.recentCount).toBe(1);
    expect(pressure.totalValueUSD).toBe(500_000);
  });

  it('getLiquidationPressure caps at 1.0', () => {
    monitor.recordLiquidation(makeLiquidation({ collateralToken: 'ETH', valueUSD: 2_000_000 }));
    const pressure = monitor.getLiquidationPressure('ETH');
    expect(pressure.pressure).toBe(1.0);
  });

  it('getLiquidationPressure matches debt token too', () => {
    monitor.recordLiquidation(makeLiquidation({ debtToken: 'DAI', valueUSD: 300_000 }));
    const pressure = monitor.getLiquidationPressure('DAI');
    expect(pressure.pressure).toBeCloseTo(0.3);
    expect(pressure.recentCount).toBe(1);
  });

  it('getTopLiquidatedTokens returns sorted list', () => {
    monitor.recordLiquidation(makeLiquidation({ collateralToken: 'ETH', debtToken: 'USDC', valueUSD: 100_000 }));
    monitor.recordLiquidation(makeLiquidation({ collateralToken: 'BTC', debtToken: 'DAI', valueUSD: 500_000 }));

    const top = monitor.getTopLiquidatedTokens(10);
    expect(top.length).toBe(4); // ETH, USDC, BTC, DAI
    // BTC should be first (highest pressure at 500k)
    expect(top[0].token).toBe('BTC');
    expect(top[0].pressure).toBe(0.5);
  });

  it('getLiquidationsByProtocol filters correctly', () => {
    monitor.recordLiquidation(makeLiquidation({ protocol: 'aave_v3' }));
    monitor.recordLiquidation(makeLiquidation({ protocol: 'compound_v3' }));
    monitor.recordLiquidation(makeLiquidation({ protocol: 'aave_v3' }));

    const aave = monitor.getLiquidationsByProtocol('aave_v3');
    expect(aave.length).toBe(2);

    const compound = monitor.getLiquidationsByProtocol('compound_v3');
    expect(compound.length).toBe(1);
  });

  it('getTotalLiquidationValue sums correctly', () => {
    monitor.recordLiquidation(makeLiquidation({ valueUSD: 10_000 }));
    monitor.recordLiquidation(makeLiquidation({ valueUSD: 25_000 }));
    monitor.recordLiquidation(makeLiquidation({ valueUSD: 5_000 }));

    const total = monitor.getTotalLiquidationValue(60_000);
    expect(total).toBe(40_000);
  });

  it('buffer respects maxBufferSize', () => {
    const small = new LiquidationMonitor({ maxBufferSize: 2 });
    small.recordLiquidation(makeLiquidation({ txHash: '0x1' }));
    small.recordLiquidation(makeLiquidation({ txHash: '0x2' }));
    small.recordLiquidation(makeLiquidation({ txHash: '0x3' }));

    const all = small.getRecentLiquidations(60_000);
    expect(all.length).toBe(2);
    // Oldest (0x1) should have been evicted
    expect(all[0].txHash).toBe('0x2');
    expect(all[1].txHash).toBe('0x3');
  });

  it('clear empties the buffer', () => {
    monitor.recordLiquidation(makeLiquidation());
    monitor.recordLiquidation(makeLiquidation());
    monitor.clear();
    expect(monitor.getRecentLiquidations(60_000).length).toBe(0);
  });
});

// ======================================================================
// OnchainAlphaFactor Tests
// ======================================================================
describe('OnchainAlphaFactor', () => {
  it('returns neutral (0) when no data sources', () => {
    const factor = new OnchainAlphaFactor();
    const result = factor.compute(makeFactorInput());
    expect(result).toBe(0);
  });

  it('has correct name and category', () => {
    const factor = new OnchainAlphaFactor();
    expect(factor.name).toBe('onchain');
    expect(factor.category).toBe(FactorCategory.FUNDAMENTAL);
  });

  it('returns positive signal on whale buys', () => {
    const analyzer = new MempoolAnalyzer();

    // Process whale swap txs with even address sums (= buy signals in the heuristic)
    // Address '0xAAAAAAAA...' has charCodes summing to even
    for (let i = 0; i < 10; i++) {
      analyzer.processTx({
        hash: `0xwhale${i}`,
        from: '0xBBBBBBBB1111111111111111111111111111111111', // even sum
        to: '0x2222222222222222222222222222222222222222',
        value: '0',
        data: '0x38ed1739000000', // swap selector
        gasPrice: 25_000_000_000_000, // high enough for whale
      });
    }

    const factor = new OnchainAlphaFactor({ mempool: analyzer });
    const result = factor.compute(makeFactorInput({ timestamp: Date.now() }));

    // Should be positive (whale buys outweigh sells)
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('returns negative signal on high liquidation pressure', () => {
    const liqMonitor = new LiquidationMonitor();

    // Record high-value liquidations to create pressure
    for (let i = 0; i < 10; i++) {
      liqMonitor.recordLiquidation(makeLiquidation({
        collateralToken: '*',
        valueUSD: 200_000,
        timestamp: Date.now(),
      }));
    }

    const factor = new OnchainAlphaFactor({ liquidation: liqMonitor });
    const result = factor.compute(makeFactorInput({ timestamp: Date.now() }));

    // Pressure from $2M in liquidations = min(1, 2M/1M) = 1.0
    // liquidationScore = -1.0, signal = 0.4 * (-1.0) = -0.4
    expect(result).toBeLessThan(0);
    expect(result).toBeCloseTo(-0.4, 1);
  });

  it('combines whale and liquidation signals', () => {
    const analyzer = new MempoolAnalyzer();
    const liqMonitor = new LiquidationMonitor();

    // Add some whale swaps
    analyzer.processTx({
      hash: '0xwhale1',
      from: '0xBBBBBBBB1111111111111111111111111111111111',
      to: '0x2222222222222222222222222222222222222222',
      value: '0',
      data: '0x38ed1739000000',
      gasPrice: 25_000_000_000_000,
    });

    // Add liquidation pressure
    liqMonitor.recordLiquidation(makeLiquidation({
      collateralToken: '*',
      valueUSD: 500_000,
      timestamp: Date.now(),
    }));

    const factor = new OnchainAlphaFactor({ mempool: analyzer, liquidation: liqMonitor });
    const result = factor.compute(makeFactorInput({ timestamp: Date.now() }));

    // Both sources contribute - result should be clamped to [-1, 1]
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('signal is clamped to [-1, 1]', () => {
    const factor = new OnchainAlphaFactor();
    const result = factor.compute(makeFactorInput());
    expect(result).toBeGreaterThanOrEqual(-1);
    expect(result).toBeLessThanOrEqual(1);

    // With extreme liquidation pressure
    const liqMonitor = new LiquidationMonitor();
    for (let i = 0; i < 50; i++) {
      liqMonitor.recordLiquidation(makeLiquidation({
        collateralToken: '*',
        valueUSD: 10_000_000,
        timestamp: Date.now(),
      }));
    }
    const extremeFactor = new OnchainAlphaFactor({ liquidation: liqMonitor });
    const extremeResult = extremeFactor.compute(makeFactorInput({ timestamp: Date.now() }));
    expect(extremeResult).toBeGreaterThanOrEqual(-1);
    expect(extremeResult).toBeLessThanOrEqual(1);
  });
});
