export interface RiskAllocation {
  name: string;         // strategy or pair name
  targetRiskPercent: number;  // target risk allocation (% of total)
  currentRiskPercent: number; // actual current risk
  weight: number;       // portfolio weight
  volatility: number;   // annualized volatility
}

export interface RiskBudgetConfig {
  totalRiskBudget?: number;     // default 20 (20% annualized vol)
  rebalanceThreshold?: number;  // default 5 (rebalance when drift > 5%)
  method?: 'equal_risk' | 'inverse_vol' | 'manual';  // default 'equal_risk'
}

export class RiskBudgetManager {
  private config: Required<RiskBudgetConfig>;
  private allocations: Map<string, RiskAllocation> = new Map();
  private dailyRiskUsed: number = 0;
  private dailyRiskLimit: number;

  constructor(config?: RiskBudgetConfig) {
    this.config = {
      totalRiskBudget: config?.totalRiskBudget ?? 20,
      rebalanceThreshold: config?.rebalanceThreshold ?? 5,
      method: config?.method ?? 'equal_risk',
    };
    this.dailyRiskLimit = this.config.totalRiskBudget / Math.sqrt(252); // daily from annualized
  }

  // Set volatilities for assets/strategies
  setVolatilities(assets: Array<{ name: string; volatility: number }>): void {
    for (const asset of assets) {
      const existing = this.allocations.get(asset.name);
      if (existing) {
        existing.volatility = asset.volatility;
      } else {
        this.allocations.set(asset.name, {
          name: asset.name,
          targetRiskPercent: 0,
          currentRiskPercent: 0,
          weight: 0,
          volatility: asset.volatility,
        });
      }
    }
    this.recalculateTargets();
  }

  // Calculate target weights based on method
  private recalculateTargets(): void {
    const assets = Array.from(this.allocations.values());
    if (assets.length === 0) return;

    if (this.config.method === 'equal_risk') {
      // Equal Risk Contribution: each asset contributes equally to total risk
      // Weight_i proportional to 1 / volatility_i
      const totalInverseVol = assets.reduce((s, a) => s + (a.volatility > 0 ? 1 / a.volatility : 0), 0);

      for (const asset of assets) {
        if (totalInverseVol > 0 && asset.volatility > 0) {
          asset.weight = (1 / asset.volatility) / totalInverseVol;
          // Equal risk means each contributes totalRisk / N
          asset.targetRiskPercent = 100 / assets.length;
        } else {
          asset.weight = 0;
          asset.targetRiskPercent = 0;
        }
      }
    } else if (this.config.method === 'inverse_vol') {
      const totalInverseVol = assets.reduce((s, a) => s + (a.volatility > 0 ? 1 / a.volatility : 0), 0);

      for (const asset of assets) {
        asset.weight = totalInverseVol > 0 && asset.volatility > 0
          ? (1 / asset.volatility) / totalInverseVol
          : 0;
        asset.targetRiskPercent = asset.weight * 100;
      }
    }
    // 'manual' mode: don't auto-calculate
  }

  // Get portfolio volatility (assuming uncorrelated for simplicity)
  private getPortfolioVolatility(assets: RiskAllocation[]): number {
    let sumSquared = 0;
    for (const a of assets) {
      sumSquared += (a.weight * a.volatility) ** 2;
    }
    return Math.sqrt(sumSquared);
  }

  // Set manual allocation
  setManualAllocation(name: string, targetRiskPercent: number, weight: number): void {
    const existing = this.allocations.get(name);
    if (existing) {
      existing.targetRiskPercent = targetRiskPercent;
      existing.weight = weight;
    }
  }

  // Update current risk usage
  updateCurrentRisk(name: string, currentRiskPercent: number): void {
    const alloc = this.allocations.get(name);
    if (alloc) {
      alloc.currentRiskPercent = currentRiskPercent;
    }
  }

  // Check if any allocation has drifted beyond threshold
  getDriftedAllocations(): RiskAllocation[] {
    return Array.from(this.allocations.values()).filter(a => {
      const drift = Math.abs(a.currentRiskPercent - a.targetRiskPercent);
      return drift > this.config.rebalanceThreshold;
    });
  }

  // Get optimal weights
  getTargetWeights(): Map<string, number> {
    const result = new Map<string, number>();
    for (const [name, alloc] of this.allocations) {
      result.set(name, alloc.weight);
    }
    return result;
  }

  // Record daily risk usage and check if budget exceeded
  recordDailyRisk(riskPercent: number): { exceeded: boolean; used: number; limit: number } {
    this.dailyRiskUsed += riskPercent;
    return {
      exceeded: this.dailyRiskUsed > this.dailyRiskLimit,
      used: this.dailyRiskUsed,
      limit: this.dailyRiskLimit,
    };
  }

  // Reset daily counter
  resetDaily(): void {
    this.dailyRiskUsed = 0;
  }

  // Get all allocations
  getAllocations(): RiskAllocation[] {
    return Array.from(this.allocations.values());
  }

  // Get total risk budget
  getTotalRiskBudget(): number {
    return this.config.totalRiskBudget;
  }

  getDailyRiskLimit(): number {
    return this.dailyRiskLimit;
  }

  // Remove an allocation
  removeAllocation(name: string): boolean {
    const deleted = this.allocations.delete(name);
    if (deleted) this.recalculateTargets();
    return deleted;
  }

  clear(): void {
    this.allocations.clear();
    this.dailyRiskUsed = 0;
  }
}
