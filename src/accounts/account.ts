export interface IAccount {
  id: string;
  name: string;
  exchange: string;        // 'binance' | 'okx' | 'dex' etc.
  initialCapital: number;
  riskProfile: AccountRiskProfile;
  enabled: boolean;
}

export interface AccountRiskProfile {
  maxPositionPercent: number;       // max single position as % of account capital
  maxTotalExposure: number;         // max total exposure %
  maxDailyLoss: number;             // max daily loss %
  maxDrawdown: number;              // max drawdown %
  independentRiskManager: boolean;  // each account gets its own RiskManager
}

export interface AccountSnapshot {
  accountId: string;
  timestamp: number;
  totalValue: number;
  cash: number;
  positions: number;
  dailyPnl: number;
  totalPnl: number;
}
