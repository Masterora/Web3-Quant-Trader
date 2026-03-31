import { describe, it, expect, beforeEach } from 'vitest';
import { AccountManager } from '../accounts/account-manager';
import { createAccountFromConfig, loadAccountsFromConfig } from '../accounts/account-registry';
import type { IAccount, AccountSnapshot } from '../accounts/account';

// ---- Helpers ----

function makeAccount(overrides: Partial<IAccount> = {}): IAccount {
  return {
    id: 'acc-1',
    name: 'Test Account',
    exchange: 'binance',
    initialCapital: 10000,
    enabled: true,
    riskProfile: {
      maxPositionPercent: 30,
      maxTotalExposure: 80,
      maxDailyLoss: 10,
      maxDrawdown: 20,
      independentRiskManager: false,
    },
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    accountId: 'acc-1',
    timestamp: Date.now(),
    totalValue: 10000,
    cash: 5000,
    positions: 2,
    dailyPnl: 100,
    totalPnl: 500,
    ...overrides,
  };
}

// ---- AccountManager Tests ----

describe('AccountManager', () => {
  let mgr: AccountManager;

  beforeEach(() => {
    mgr = new AccountManager();
  });

  // -- addAccount / getAccount --

  it('addAccount and getAccount return the account', () => {
    const acc = makeAccount();
    mgr.addAccount(acc);
    expect(mgr.getAccount('acc-1')).toBe(acc);
  });

  it('getAccount returns undefined for non-existent id', () => {
    expect(mgr.getAccount('nonexistent')).toBeUndefined();
  });

  // -- getAllAccounts / getEnabledAccounts --

  it('getAllAccounts returns all added accounts', () => {
    mgr.addAccount(makeAccount({ id: 'a' }));
    mgr.addAccount(makeAccount({ id: 'b' }));
    expect(mgr.getAllAccounts()).toHaveLength(2);
  });

  it('getEnabledAccounts filters disabled accounts', () => {
    mgr.addAccount(makeAccount({ id: 'a', enabled: true }));
    mgr.addAccount(makeAccount({ id: 'b', enabled: false }));
    mgr.addAccount(makeAccount({ id: 'c', enabled: true }));
    const enabled = mgr.getEnabledAccounts();
    expect(enabled).toHaveLength(2);
    expect(enabled.map(a => a.id).sort()).toEqual(['a', 'c']);
  });

  // -- removeAccount --

  it('removeAccount returns true for existing account', () => {
    mgr.addAccount(makeAccount({ id: 'x' }));
    expect(mgr.removeAccount('x')).toBe(true);
    expect(mgr.getAccount('x')).toBeUndefined();
  });

  it('removeAccount returns false for non-existent account', () => {
    expect(mgr.removeAccount('ghost')).toBe(false);
  });

  it('removeAccount also removes associated snapshot', () => {
    mgr.addAccount(makeAccount({ id: 'x' }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'x' }));
    mgr.removeAccount('x');
    expect(mgr.getSnapshot('x')).toBeUndefined();
  });

  // -- updateSnapshot / getSnapshot --

  it('updateSnapshot and getSnapshot round-trip', () => {
    mgr.addAccount(makeAccount());
    const snap = makeSnapshot({ dailyPnl: 250 });
    mgr.updateSnapshot(snap);
    expect(mgr.getSnapshot('acc-1')).toBe(snap);
  });

  it('getSnapshot returns undefined when no snapshot exists', () => {
    expect(mgr.getSnapshot('acc-1')).toBeUndefined();
  });

  // -- getTotalExposure --

  it('getTotalExposure returns 0 when no snapshots', () => {
    mgr.addAccount(makeAccount({ id: 'a' }));
    expect(mgr.getTotalExposure()).toBe(0);
  });

  it('getTotalExposure returns 0 when no accounts', () => {
    expect(mgr.getTotalExposure()).toBe(0);
  });

  it('getTotalExposure computes correct percentage', () => {
    // Account with 10000 capital, snapshot: totalValue=10000, cash=5000 => exposure=5000
    mgr.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10000, cash: 5000 }));
    // exposure = 5000 / 10000 * 100 = 50%
    expect(mgr.getTotalExposure()).toBe(50);
  });

  it('getTotalExposure sums across multiple accounts', () => {
    mgr.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    mgr.addAccount(makeAccount({ id: 'b', initialCapital: 10000 }));
    // a: exposure = 10000 - 6000 = 4000
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10000, cash: 6000 }));
    // b: exposure = 8000 - 3000 = 5000
    mgr.updateSnapshot(makeSnapshot({ accountId: 'b', totalValue: 8000, cash: 3000 }));
    // total exposure = 9000, total capital = 20000 => 45%
    expect(mgr.getTotalExposure()).toBe(45);
  });

  // -- getTotalDailyPnl --

  it('getTotalDailyPnl sums across accounts', () => {
    mgr.addAccount(makeAccount({ id: 'a' }));
    mgr.addAccount(makeAccount({ id: 'b' }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', dailyPnl: 200 }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'b', dailyPnl: -50 }));
    expect(mgr.getTotalDailyPnl()).toBe(150);
  });

  it('getTotalDailyPnl returns 0 with no snapshots', () => {
    expect(mgr.getTotalDailyPnl()).toBe(0);
  });

  // -- getTotalDailyPnlPercent --

  it('getTotalDailyPnlPercent relative to total capital', () => {
    mgr.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    mgr.addAccount(makeAccount({ id: 'b', initialCapital: 10000 }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', dailyPnl: 500 }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'b', dailyPnl: -100 }));
    // total pnl = 400, total capital = 20000 => 2%
    expect(mgr.getTotalDailyPnlPercent()).toBe(2);
  });

  it('getTotalDailyPnlPercent returns 0 when no accounts', () => {
    expect(mgr.getTotalDailyPnlPercent()).toBe(0);
  });

  // -- canTrade --

  it('canTrade returns false for non-existent account', () => {
    expect(mgr.canTrade('ghost')).toBe(false);
  });

  it('canTrade returns false for disabled account', () => {
    mgr.addAccount(makeAccount({ id: 'disabled', enabled: false }));
    expect(mgr.canTrade('disabled')).toBe(false);
  });

  it('canTrade returns true under normal conditions', () => {
    mgr.addAccount(makeAccount({ id: 'a' }));
    expect(mgr.canTrade('a')).toBe(true);
  });

  it('canTrade returns false when global exposure exceeded', () => {
    // globalMaxExposure defaults to 100%
    const manager = new AccountManager({ globalMaxExposure: 50 });
    manager.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    // exposure = 10000 - 2000 = 8000 => 80% > 50%
    manager.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10000, cash: 2000, dailyPnl: 0 }));
    expect(manager.canTrade('a')).toBe(false);
  });

  it('canTrade returns false when global daily loss exceeded', () => {
    const manager = new AccountManager({ globalMaxDailyLoss: 5 });
    manager.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    // dailyPnl = -600 => -6% which exceeds 5%
    manager.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 9400, cash: 9400, dailyPnl: -600 }));
    expect(manager.canTrade('a')).toBe(false);
  });

  it('canTrade allows trading when global daily pnl is positive even if percent exceeds threshold', () => {
    const manager = new AccountManager({ globalMaxDailyLoss: 5 });
    manager.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    // dailyPnl = +600 => +6% — positive, so should still allow
    manager.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10600, cash: 10600, dailyPnl: 600 }));
    expect(manager.canTrade('a')).toBe(true);
  });

  it('canTrade returns false when account-level daily loss exceeded', () => {
    mgr.addAccount(makeAccount({
      id: 'a',
      initialCapital: 10000,
      riskProfile: {
        maxPositionPercent: 30,
        maxTotalExposure: 80,
        maxDailyLoss: 5,   // 5% max daily loss
        maxDrawdown: 20,
        independentRiskManager: false,
      },
    }));
    // dailyPnl = -600 => 6% > 5% account limit
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 9400, cash: 9400, dailyPnl: -600 }));
    expect(mgr.canTrade('a')).toBe(false);
  });

  it('canTrade returns true when account daily loss is within limits', () => {
    mgr.addAccount(makeAccount({
      id: 'a',
      initialCapital: 10000,
      riskProfile: {
        maxPositionPercent: 30,
        maxTotalExposure: 80,
        maxDailyLoss: 10,
        maxDrawdown: 20,
        independentRiskManager: false,
      },
    }));
    // dailyPnl = -500 => 5% < 10% limit
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 9500, cash: 9500, dailyPnl: -500 }));
    expect(mgr.canTrade('a')).toBe(true);
  });

  // -- getGlobalStats --

  it('getGlobalStats returns correct values', () => {
    mgr.addAccount(makeAccount({ id: 'a', initialCapital: 10000, enabled: true }));
    mgr.addAccount(makeAccount({ id: 'b', initialCapital: 5000, enabled: false }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10500, cash: 6000, dailyPnl: 200 }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'b', totalValue: 4800, cash: 4800, dailyPnl: -100 }));

    const stats = mgr.getGlobalStats();
    expect(stats.totalAccounts).toBe(2);
    expect(stats.enabledAccounts).toBe(1);
    expect(stats.totalCapital).toBe(15000);
    // exposure: (10500 - 6000) + (4800 - 4800) = 4500 => 4500/15000*100 = 30%
    expect(stats.totalExposurePercent).toBe(30);
    // dailyPnl: 200 + (-100) = 100
    expect(stats.totalDailyPnl).toBe(100);
    // dailyPnlPercent: 100/15000*100 ≈ 0.6667%
    expect(stats.totalDailyPnlPercent).toBeCloseTo(0.6667, 3);
  });

  it('getGlobalStats with no accounts returns zeroes', () => {
    const stats = mgr.getGlobalStats();
    expect(stats.totalAccounts).toBe(0);
    expect(stats.enabledAccounts).toBe(0);
    expect(stats.totalCapital).toBe(0);
    expect(stats.totalExposurePercent).toBe(0);
    expect(stats.totalDailyPnl).toBe(0);
    expect(stats.totalDailyPnlPercent).toBe(0);
  });

  // -- clear --

  it('clear empties all accounts and snapshots', () => {
    mgr.addAccount(makeAccount({ id: 'a' }));
    mgr.addAccount(makeAccount({ id: 'b' }));
    mgr.updateSnapshot(makeSnapshot({ accountId: 'a' }));
    mgr.clear();
    expect(mgr.getAllAccounts()).toHaveLength(0);
    expect(mgr.getSnapshot('a')).toBeUndefined();
  });

  // -- Multiple accounts interaction --

  it('multiple accounts interact correctly for canTrade', () => {
    const manager = new AccountManager({ globalMaxExposure: 60 });
    manager.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    manager.addAccount(makeAccount({ id: 'b', initialCapital: 10000 }));

    // a: exposure = 10000 - 5000 = 5000
    manager.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10000, cash: 5000, dailyPnl: 0 }));
    // b: exposure = 10000 - 3000 = 7000
    // total exposure = 12000 / 20000 = 60%
    manager.updateSnapshot(makeSnapshot({ accountId: 'b', totalValue: 10000, cash: 3000, dailyPnl: 0 }));

    // 60% >= globalMaxExposure of 60%, so both should be blocked
    expect(manager.canTrade('a')).toBe(false);
    expect(manager.canTrade('b')).toBe(false);
  });

  // -- Constructor defaults --

  it('uses default config values when none provided', () => {
    const manager = new AccountManager();
    manager.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    // With defaults (100% exposure, 20% daily loss), normal trading should be allowed
    expect(manager.canTrade('a')).toBe(true);
  });

  it('uses custom config values when provided', () => {
    const manager = new AccountManager({ globalMaxExposure: 10, globalMaxDailyLoss: 2 });
    manager.addAccount(makeAccount({ id: 'a', initialCapital: 10000 }));
    // exposure = 5000/10000 = 50% > 10%
    manager.updateSnapshot(makeSnapshot({ accountId: 'a', totalValue: 10000, cash: 5000, dailyPnl: 0 }));
    expect(manager.canTrade('a')).toBe(false);
  });

  it('addAccount overwrites account with same id', () => {
    const accV1 = makeAccount({ id: 'x', name: 'Version 1' });
    const accV2 = makeAccount({ id: 'x', name: 'Version 2' });
    mgr.addAccount(accV1);
    mgr.addAccount(accV2);
    expect(mgr.getAccount('x')?.name).toBe('Version 2');
    expect(mgr.getAllAccounts()).toHaveLength(1);
  });
});

// ---- createAccountFromConfig Tests ----

describe('createAccountFromConfig', () => {
  it('applies default values when riskProfile is omitted', () => {
    const acc = createAccountFromConfig({
      id: 'cfg-1',
      name: 'Config Account',
      exchange: 'okx',
      initialCapital: 5000,
    });

    expect(acc.id).toBe('cfg-1');
    expect(acc.name).toBe('Config Account');
    expect(acc.exchange).toBe('okx');
    expect(acc.initialCapital).toBe(5000);
    expect(acc.enabled).toBe(true);
    expect(acc.riskProfile).toEqual({
      maxPositionPercent: 30,
      maxTotalExposure: 80,
      maxDailyLoss: 10,
      maxDrawdown: 20,
      independentRiskManager: false,
    });
  });

  it('preserves custom riskProfile values', () => {
    const acc = createAccountFromConfig({
      id: 'cfg-2',
      name: 'Custom',
      exchange: 'binance',
      initialCapital: 20000,
      enabled: false,
      riskProfile: {
        maxPositionPercent: 50,
        maxTotalExposure: 90,
        maxDailyLoss: 15,
        maxDrawdown: 30,
        independentRiskManager: true,
      },
    });

    expect(acc.enabled).toBe(false);
    expect(acc.riskProfile.maxPositionPercent).toBe(50);
    expect(acc.riskProfile.maxTotalExposure).toBe(90);
    expect(acc.riskProfile.maxDailyLoss).toBe(15);
    expect(acc.riskProfile.maxDrawdown).toBe(30);
    expect(acc.riskProfile.independentRiskManager).toBe(true);
  });

  it('enabled defaults to true', () => {
    const acc = createAccountFromConfig({
      id: 'cfg-3',
      name: 'Default Enabled',
      exchange: 'dex',
      initialCapital: 1000,
    });
    expect(acc.enabled).toBe(true);
  });

  it('applies partial riskProfile defaults', () => {
    const acc = createAccountFromConfig({
      id: 'cfg-4',
      name: 'Partial',
      exchange: 'binance',
      initialCapital: 3000,
      riskProfile: {
        maxPositionPercent: 40,
        // other fields should get defaults
      },
    });

    expect(acc.riskProfile.maxPositionPercent).toBe(40);
    expect(acc.riskProfile.maxTotalExposure).toBe(80);
    expect(acc.riskProfile.maxDailyLoss).toBe(10);
    expect(acc.riskProfile.maxDrawdown).toBe(20);
    expect(acc.riskProfile.independentRiskManager).toBe(false);
  });
});

// ---- loadAccountsFromConfig Tests ----

describe('loadAccountsFromConfig', () => {
  it('creates array of accounts from config array', () => {
    const configs = [
      { id: 'a', name: 'A', exchange: 'binance', initialCapital: 1000 },
      { id: 'b', name: 'B', exchange: 'okx', initialCapital: 2000 },
      { id: 'c', name: 'C', exchange: 'dex', initialCapital: 3000 },
    ];
    const accounts = loadAccountsFromConfig(configs);
    expect(accounts).toHaveLength(3);
    expect(accounts[0].id).toBe('a');
    expect(accounts[1].id).toBe('b');
    expect(accounts[2].id).toBe('c');
    // Each should have default risk profiles
    for (const acc of accounts) {
      expect(acc.enabled).toBe(true);
      expect(acc.riskProfile.maxPositionPercent).toBe(30);
    }
  });

  it('empty array returns empty result', () => {
    const accounts = loadAccountsFromConfig([]);
    expect(accounts).toEqual([]);
  });
});
