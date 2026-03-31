import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrategyHotSwap, StrategyFunction } from '../strategies/hot-swap';
import { StrategyVersionManager } from '../strategies/strategy-versioning';

describe('StrategyHotSwap', () => {
  let swap: StrategyHotSwap;
  const mockCurrentFn: StrategyFunction = () => ({ signal: 'BUY', confidence: 0.8 });
  const mockCanaryFn: StrategyFunction = () => ({ signal: 'SELL', confidence: 0.6 });

  beforeEach(() => {
    swap = new StrategyHotSwap('sma_cross');
  });

  it('constructor: starts in idle state', () => {
    const state = swap.getState();
    expect(state.status).toBe('idle');
    expect(state.currentStrategy).toBe('sma_cross');
    expect(state.canaryStrategy).toBeNull();
    expect(state.deployedAt).toBeNull();
  });

  it('deploy: transitions to canary state', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    const state = swap.getState();
    expect(state.status).toBe('canary');
    expect(state.canaryStrategy).toBe('ema_cross');
    expect(state.deployedAt).toBeGreaterThan(0);
  });

  it('route: returns current when idle', () => {
    expect(swap.route()).toBe('current');
  });

  it('route: distributes based on canary percent', () => {
    // Default canary percent is 10, so trades 1-9 go canary, 10-99 go current
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    const results: string[] = [];
    for (let i = 0; i < 100; i++) {
      results.push(swap.route());
    }
    const canaryCount = results.filter(r => r === 'canary').length;
    const currentCount = results.filter(r => r === 'current').length;
    expect(canaryCount).toBe(10);
    expect(currentCount).toBe(90);
  });

  it('recordTrade: tracks canary PnL', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.recordTrade('canary', 50);
    swap.recordTrade('canary', -20);
    const state = swap.getState();
    expect(state.canaryTrades).toBe(2);
    expect(state.canaryPnL).toBe(30);
  });

  it('recordTrade: tracks current PnL', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.recordTrade('current', 100);
    swap.recordTrade('current', 25);
    const state = swap.getState();
    expect(state.currentTrades).toBe(2);
    expect(state.currentPnL).toBe(125);
  });

  it('promote: transitions to promoted state', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.promote();
    const state = swap.getState();
    expect(state.status).toBe('promoted');
    expect(state.canaryStrategy).toBeNull();
  });

  it('promote: updates current strategy name', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.promote();
    expect(swap.getCurrentStrategy()).toBe('ema_cross');
  });

  it('rollback: transitions to rolledback state', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.rollback();
    const state = swap.getState();
    expect(state.status).toBe('rolledback');
    expect(state.canaryStrategy).toBeNull();
  });

  it('isCanaryActive: reflects canary state', () => {
    expect(swap.isCanaryActive()).toBe(false);
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    expect(swap.isCanaryActive()).toBe(true);
    swap.promote();
    expect(swap.isCanaryActive()).toBe(false);
  });

  it('getCurrentStrategy: returns correct name', () => {
    expect(swap.getCurrentStrategy()).toBe('sma_cross');
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    expect(swap.getCurrentStrategy()).toBe('sma_cross');
    swap.promote();
    expect(swap.getCurrentStrategy()).toBe('ema_cross');
  });

  it('getState: returns copy of state', () => {
    const state1 = swap.getState();
    const state2 = swap.getState();
    expect(state1).toEqual(state2);
    expect(state1).not.toBe(state2); // different object references
  });

  it('auto-promote: promotes when canary outperforms', () => {
    const autoSwap = new StrategyHotSwap('sma_cross', {
      autoPromote: true,
      maxTrades: 3,
    });
    autoSwap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    // Record canary trades with positive PnL
    autoSwap.recordTrade('canary', 100);
    autoSwap.recordTrade('canary', 80);
    // Record current with worse PnL
    autoSwap.recordTrade('current', 10);
    // Third canary trade triggers auto-promote check (canaryTrades >= 3)
    autoSwap.recordTrade('canary', 60);
    expect(autoSwap.getState().status).toBe('promoted');
    expect(autoSwap.getCurrentStrategy()).toBe('ema_cross');
  });

  it('auto-promote: rollbacks when canary underperforms', () => {
    const autoSwap = new StrategyHotSwap('sma_cross', {
      autoPromote: true,
      maxTrades: 3,
    });
    autoSwap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    // Record current with positive PnL
    autoSwap.recordTrade('current', 100);
    // Record canary with negative PnL
    autoSwap.recordTrade('canary', -10);
    autoSwap.recordTrade('canary', -20);
    autoSwap.recordTrade('canary', -15);
    expect(autoSwap.getState().status).toBe('rolledback');
    expect(autoSwap.getCurrentStrategy()).toBe('sma_cross');
  });

  it('recordError: increments error count', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.recordError();
    expect(swap.getState().errors).toBe(1);
  });

  it('recordError: rollback after 3 errors when enabled', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.recordError();
    swap.recordError();
    expect(swap.isCanaryActive()).toBe(true);
    swap.recordError();
    expect(swap.getState().status).toBe('rolledback');
  });

  it('recordError: does not rollback when disabled', () => {
    const noRollback = new StrategyHotSwap('sma_cross', { rollbackOnError: false });
    noRollback.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    noRollback.recordError();
    noRollback.recordError();
    noRollback.recordError();
    noRollback.recordError();
    expect(noRollback.isCanaryActive()).toBe(true);
    expect(noRollback.getState().errors).toBe(4);
  });

  it('promote: noop when not in canary state', () => {
    swap.promote(); // idle state
    expect(swap.getState().status).toBe('idle');
  });

  it('rollback: noop when not in canary state', () => {
    swap.rollback(); // idle state
    expect(swap.getState().status).toBe('idle');
  });

  it('deploy: resets counters', () => {
    swap.deploy('ema_cross', mockCanaryFn, mockCurrentFn);
    swap.recordTrade('canary', 50);
    swap.recordTrade('current', 30);
    swap.recordError();
    // Re-deploy should reset all counters
    swap.deploy('rsi_strat', mockCanaryFn, mockCurrentFn);
    const state = swap.getState();
    expect(state.canaryTrades).toBe(0);
    expect(state.currentTrades).toBe(0);
    expect(state.canaryPnL).toBe(0);
    expect(state.currentPnL).toBe(0);
    expect(state.errors).toBe(0);
    expect(state.canaryStrategy).toBe('rsi_strat');
  });
});

describe('StrategyVersionManager', () => {
  let mgr: StrategyVersionManager;

  beforeEach(() => {
    mgr = new StrategyVersionManager();
  });

  it('register: creates new version entry', () => {
    mgr.register('sma', '1.0.0');
    const v = mgr.getVersion('sma', '1.0.0');
    expect(v).toBeDefined();
    expect(v!.name).toBe('sma');
    expect(v!.version).toBe('1.0.0');
    expect(v!.isActive).toBe(true);
    expect(v!.trades).toBe(0);
  });

  it('register: idempotent for same version', () => {
    mgr.register('sma', '1.0.0');
    mgr.register('sma', '1.0.0');
    expect(mgr.getVersionCount()).toBe(1);
  });

  it('recordTrade: updates PnL and trade count', () => {
    mgr.register('sma', '1.0.0');
    mgr.recordTrade('sma', '1.0.0', 50);
    mgr.recordTrade('sma', '1.0.0', -20);
    const v = mgr.getVersion('sma', '1.0.0')!;
    expect(v.trades).toBe(2);
    expect(v.totalPnL).toBe(30);
    expect(v.avgPnL).toBe(15);
  });

  it('recordTrade: updates win rate correctly', () => {
    mgr.register('sma', '1.0.0');
    mgr.recordTrade('sma', '1.0.0', 100);  // win
    mgr.recordTrade('sma', '1.0.0', -50);  // loss
    mgr.recordTrade('sma', '1.0.0', 30);   // win
    mgr.recordTrade('sma', '1.0.0', 20);   // win
    const v = mgr.getVersion('sma', '1.0.0')!;
    expect(v.winRate).toBeCloseTo(0.75);
  });

  it('compare: returns correct winner', () => {
    mgr.register('sma', '1.0.0');
    mgr.register('sma', '2.0.0');
    mgr.recordTrade('sma', '1.0.0', 100);
    mgr.recordTrade('sma', '2.0.0', 200);
    const result = mgr.compare('sma', '1.0.0', 'sma', '2.0.0');
    expect(result.winner).toBe('sma@2.0.0');
    expect(result.metrics.pnlDiff).toBe(-100); // vA.avgPnL - vB.avgPnL
  });

  it('compare: handles missing versions', () => {
    mgr.register('sma', '1.0.0');
    mgr.recordTrade('sma', '1.0.0', 50);
    const result = mgr.compare('sma', '1.0.0', 'ema', '1.0.0');
    // sma@1.0.0 has avgPnL 50, ema@1.0.0 is empty (avgPnL 0)
    expect(result.winner).toBe('sma@1.0.0');
    expect(result.versionB.isActive).toBe(false);
  });

  it('getVersion: returns correct version', () => {
    mgr.register('sma', '1.0.0');
    mgr.register('sma', '2.0.0');
    const v = mgr.getVersion('sma', '2.0.0');
    expect(v).toBeDefined();
    expect(v!.version).toBe('2.0.0');
  });

  it('getVersions: returns all versions for name', () => {
    mgr.register('sma', '1.0.0');
    mgr.register('sma', '2.0.0');
    mgr.register('ema', '1.0.0');
    const versions = mgr.getVersions('sma');
    expect(versions).toHaveLength(2);
    expect(versions.every(v => v.name === 'sma')).toBe(true);
  });

  it('getAllVersions: returns everything', () => {
    mgr.register('sma', '1.0.0');
    mgr.register('ema', '1.0.0');
    mgr.register('rsi', '1.0.0');
    expect(mgr.getAllVersions()).toHaveLength(3);
  });

  it('deactivate: sets isActive to false', () => {
    mgr.register('sma', '1.0.0');
    mgr.deactivate('sma', '1.0.0');
    expect(mgr.getVersion('sma', '1.0.0')!.isActive).toBe(false);
  });

  it('getVersionCount: tracks count', () => {
    expect(mgr.getVersionCount()).toBe(0);
    mgr.register('sma', '1.0.0');
    mgr.register('sma', '2.0.0');
    expect(mgr.getVersionCount()).toBe(2);
  });
});
