export interface HotSwapConfig {
  canaryPercent?: number;   // 0-100, percent of signals routed to new strategy, default 10
  maxTrades?: number;       // max trades before auto-promotion decision, default 20
  autoPromote?: boolean;    // auto-promote if new strategy outperforms, default false
  rollbackOnError?: boolean; // rollback on errors, default true
}

export interface DeploymentState {
  status: 'idle' | 'canary' | 'promoted' | 'rolledback';
  currentStrategy: string;
  canaryStrategy: string | null;
  canaryPercent: number;
  canaryTrades: number;
  currentTrades: number;
  canaryPnL: number;
  currentPnL: number;
  deployedAt: number | null;
  errors: number;
}

export type StrategyFunction = (pair: string, candles: any[]) => { signal: string; confidence: number };

export class StrategyHotSwap {
  private state: DeploymentState;
  private config: Required<HotSwapConfig>;
  private currentFn: StrategyFunction | null = null;
  private canaryFn: StrategyFunction | null = null;
  private tradeCounter: number = 0;

  constructor(currentStrategy: string, config?: HotSwapConfig) {
    this.config = {
      canaryPercent: config?.canaryPercent ?? 10,
      maxTrades: config?.maxTrades ?? 20,
      autoPromote: config?.autoPromote ?? false,
      rollbackOnError: config?.rollbackOnError ?? true,
    };
    this.state = {
      status: 'idle',
      currentStrategy,
      canaryStrategy: null,
      canaryPercent: this.config.canaryPercent,
      canaryTrades: 0,
      currentTrades: 0,
      canaryPnL: 0,
      currentPnL: 0,
      deployedAt: null,
      errors: 0,
    };
  }

  // Deploy a new strategy as canary
  deploy(canaryStrategy: string, canaryFn: StrategyFunction, currentFn: StrategyFunction): void {
    this.state.status = 'canary';
    this.state.canaryStrategy = canaryStrategy;
    this.state.canaryPercent = this.config.canaryPercent;
    this.state.deployedAt = Date.now();
    this.state.canaryTrades = 0;
    this.state.currentTrades = 0;
    this.state.canaryPnL = 0;
    this.state.currentPnL = 0;
    this.state.errors = 0;
    this.canaryFn = canaryFn;
    this.currentFn = currentFn;
  }

  // Route a trading decision — returns which strategy to use
  route(): 'current' | 'canary' {
    if (this.state.status !== 'canary') return 'current';
    // Route based on canary percent
    this.tradeCounter++;
    return (this.tradeCounter % 100) < this.state.canaryPercent ? 'canary' : 'current';
  }

  // Record a trade result for scoring
  recordTrade(strategy: 'current' | 'canary', pnl: number): void {
    if (strategy === 'canary') {
      this.state.canaryTrades++;
      this.state.canaryPnL += pnl;
    } else {
      this.state.currentTrades++;
      this.state.currentPnL += pnl;
    }

    // Auto-promote check
    if (this.config.autoPromote && this.state.canaryTrades >= this.config.maxTrades) {
      const canaryAvg = this.state.canaryPnL / this.state.canaryTrades;
      const currentAvg = this.state.currentTrades > 0
        ? this.state.currentPnL / this.state.currentTrades
        : 0;
      if (canaryAvg > currentAvg) {
        this.promote();
      } else {
        this.rollback();
      }
    }
  }

  // Record an error in canary
  recordError(): void {
    this.state.errors++;
    if (this.config.rollbackOnError && this.state.errors >= 3) {
      this.rollback();
    }
  }

  // Promote canary to current
  promote(): void {
    if (this.state.status !== 'canary') return;
    this.state.currentStrategy = this.state.canaryStrategy!;
    this.state.canaryStrategy = null;
    this.state.status = 'promoted';
    this.currentFn = this.canaryFn;
    this.canaryFn = null;
  }

  // Rollback canary deployment
  rollback(): void {
    if (this.state.status !== 'canary') return;
    this.state.canaryStrategy = null;
    this.state.status = 'rolledback';
    this.canaryFn = null;
  }

  // Get current state
  getState(): DeploymentState {
    return { ...this.state };
  }

  isCanaryActive(): boolean {
    return this.state.status === 'canary';
  }

  getCurrentStrategy(): string {
    return this.state.currentStrategy;
  }
}
