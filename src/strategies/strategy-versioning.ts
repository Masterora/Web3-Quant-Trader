export interface StrategyVersion {
  name: string;
  version: string;
  deployedAt: number;
  trades: number;
  totalPnL: number;
  winRate: number;
  avgPnL: number;
  sharpeEstimate: number;
  isActive: boolean;
}

export interface ComparisonResult {
  winner: string;
  versionA: StrategyVersion;
  versionB: StrategyVersion;
  metrics: {
    pnlDiff: number;
    winRateDiff: number;
    sharpeDiff: number;
  };
}

export class StrategyVersionManager {
  private versions: Map<string, StrategyVersion> = new Map();  // key = "name@version"

  // Register a new version
  register(name: string, version: string): void {
    const key = `${name}@${version}`;
    if (this.versions.has(key)) return;
    this.versions.set(key, {
      name,
      version,
      deployedAt: Date.now(),
      trades: 0,
      totalPnL: 0,
      winRate: 0,
      avgPnL: 0,
      sharpeEstimate: 0,
      isActive: true,
    });
  }

  // Record a trade for a version
  recordTrade(name: string, version: string, pnl: number): void {
    const key = `${name}@${version}`;
    const v = this.versions.get(key);
    if (!v) return;
    v.trades++;
    v.totalPnL += pnl;
    v.avgPnL = v.totalPnL / v.trades;
    // Simple win rate: count positive trades
    // We'll track wins with a running calculation
    const prevWins = Math.round(v.winRate * (v.trades - 1));
    const newWins = prevWins + (pnl > 0 ? 1 : 0);
    v.winRate = newWins / v.trades;
  }

  // Compare two versions
  compare(nameA: string, versionA: string, nameB: string, versionB: string): ComparisonResult {
    const keyA = `${nameA}@${versionA}`;
    const keyB = `${nameB}@${versionB}`;
    const vA = this.versions.get(keyA) ?? this.emptyVersion(nameA, versionA);
    const vB = this.versions.get(keyB) ?? this.emptyVersion(nameB, versionB);

    const winner = vA.avgPnL >= vB.avgPnL ? keyA : keyB;

    return {
      winner,
      versionA: { ...vA },
      versionB: { ...vB },
      metrics: {
        pnlDiff: vA.avgPnL - vB.avgPnL,
        winRateDiff: vA.winRate - vB.winRate,
        sharpeDiff: vA.sharpeEstimate - vB.sharpeEstimate,
      },
    };
  }

  // Get version info
  getVersion(name: string, version: string): StrategyVersion | undefined {
    return this.versions.get(`${name}@${version}`);
  }

  // Get all versions for a strategy
  getVersions(name: string): StrategyVersion[] {
    return Array.from(this.versions.values()).filter(v => v.name === name);
  }

  // Get all versions
  getAllVersions(): StrategyVersion[] {
    return Array.from(this.versions.values());
  }

  // Deactivate a version
  deactivate(name: string, version: string): void {
    const v = this.versions.get(`${name}@${version}`);
    if (v) v.isActive = false;
  }

  // Get version count
  getVersionCount(): number {
    return this.versions.size;
  }

  private emptyVersion(name: string, version: string): StrategyVersion {
    return {
      name, version, deployedAt: 0, trades: 0,
      totalPnL: 0, winRate: 0, avgPnL: 0, sharpeEstimate: 0, isActive: false,
    };
  }
}
