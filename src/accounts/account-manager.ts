import type { IAccount, AccountSnapshot } from './account';

export interface AccountManagerConfig {
  globalMaxExposure?: number;   // default 100% — all accounts combined
  globalMaxDailyLoss?: number;  // default 20% — across all accounts
}

export class AccountManager {
  private accounts: Map<string, IAccount> = new Map();
  private accountSnapshots: Map<string, AccountSnapshot> = new Map();
  private config: Required<AccountManagerConfig>;

  constructor(config?: AccountManagerConfig) {
    this.config = {
      globalMaxExposure: config?.globalMaxExposure ?? 100,
      globalMaxDailyLoss: config?.globalMaxDailyLoss ?? 20,
    };
  }

  addAccount(account: IAccount): void {
    this.accounts.set(account.id, account);
  }

  removeAccount(id: string): boolean {
    this.accountSnapshots.delete(id);
    return this.accounts.delete(id);
  }

  getAccount(id: string): IAccount | undefined {
    return this.accounts.get(id);
  }

  getAllAccounts(): IAccount[] {
    return Array.from(this.accounts.values());
  }

  getEnabledAccounts(): IAccount[] {
    return this.getAllAccounts().filter(a => a.enabled);
  }

  updateSnapshot(snapshot: AccountSnapshot): void {
    this.accountSnapshots.set(snapshot.accountId, snapshot);
  }

  getSnapshot(accountId: string): AccountSnapshot | undefined {
    return this.accountSnapshots.get(accountId);
  }

  // Global risk checks
  getTotalExposure(): number {
    let totalExposure = 0;
    let totalCapital = 0;
    for (const account of this.accounts.values()) {
      const snap = this.accountSnapshots.get(account.id);
      if (snap) {
        totalExposure += snap.totalValue - snap.cash;
        totalCapital += account.initialCapital;
      } else {
        totalCapital += account.initialCapital;
      }
    }
    if (totalCapital === 0) return 0;
    return (totalExposure / totalCapital) * 100;
  }

  getTotalDailyPnl(): number {
    let totalDailyPnl = 0;
    for (const snap of this.accountSnapshots.values()) {
      totalDailyPnl += snap.dailyPnl;
    }
    return totalDailyPnl;
  }

  getTotalDailyPnlPercent(): number {
    let totalCapital = 0;
    for (const account of this.accounts.values()) {
      totalCapital += account.initialCapital;
    }
    if (totalCapital === 0) return 0;
    return (this.getTotalDailyPnl() / totalCapital) * 100;
  }

  canTrade(accountId: string): boolean {
    const account = this.accounts.get(accountId);
    if (!account || !account.enabled) return false;

    // Check global exposure
    if (this.getTotalExposure() >= this.config.globalMaxExposure) return false;

    // Check global daily loss
    if (Math.abs(this.getTotalDailyPnlPercent()) >= this.config.globalMaxDailyLoss) {
      if (this.getTotalDailyPnl() < 0) return false;
    }

    // Check account-level daily loss
    const snap = this.accountSnapshots.get(accountId);
    if (snap) {
      const dailyLossPercent = Math.abs(snap.dailyPnl) / account.initialCapital * 100;
      if (snap.dailyPnl < 0 && dailyLossPercent >= account.riskProfile.maxDailyLoss) {
        return false;
      }
    }

    return true;
  }

  getGlobalStats(): {
    totalAccounts: number;
    enabledAccounts: number;
    totalCapital: number;
    totalExposurePercent: number;
    totalDailyPnl: number;
    totalDailyPnlPercent: number;
  } {
    return {
      totalAccounts: this.accounts.size,
      enabledAccounts: this.getEnabledAccounts().length,
      totalCapital: Array.from(this.accounts.values()).reduce((s, a) => s + a.initialCapital, 0),
      totalExposurePercent: this.getTotalExposure(),
      totalDailyPnl: this.getTotalDailyPnl(),
      totalDailyPnlPercent: this.getTotalDailyPnlPercent(),
    };
  }

  clear(): void {
    this.accounts.clear();
    this.accountSnapshots.clear();
  }
}
