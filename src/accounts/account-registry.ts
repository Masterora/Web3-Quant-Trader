import type { IAccount } from './account';

export interface AccountConfig {
  id: string;
  name: string;
  exchange: string;
  initialCapital: number;
  enabled?: boolean;
  riskProfile?: {
    maxPositionPercent?: number;
    maxTotalExposure?: number;
    maxDailyLoss?: number;
    maxDrawdown?: number;
    independentRiskManager?: boolean;
  };
}

export function createAccountFromConfig(cfg: AccountConfig): IAccount {
  return {
    id: cfg.id,
    name: cfg.name,
    exchange: cfg.exchange,
    initialCapital: cfg.initialCapital,
    enabled: cfg.enabled ?? true,
    riskProfile: {
      maxPositionPercent: cfg.riskProfile?.maxPositionPercent ?? 30,
      maxTotalExposure: cfg.riskProfile?.maxTotalExposure ?? 80,
      maxDailyLoss: cfg.riskProfile?.maxDailyLoss ?? 10,
      maxDrawdown: cfg.riskProfile?.maxDrawdown ?? 20,
      independentRiskManager: cfg.riskProfile?.independentRiskManager ?? false,
    },
  };
}

export function loadAccountsFromConfig(accounts: AccountConfig[]): IAccount[] {
  return accounts.map(createAccountFromConfig);
}
