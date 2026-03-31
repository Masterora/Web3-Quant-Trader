export interface FundingRateEntry {
  exchange: string;
  pair: string;
  rate: number;           // funding rate (e.g. 0.0001 = 0.01%)
  timestamp: number;
  nextFundingTime?: number;
}

export interface FundingAlertConfig {
  highRateThreshold?: number;    // default 0.001 (0.1%)
  negativeRateThreshold?: number; // default -0.001
  divergenceThreshold?: number;  // default 0.0005 (0.05%)
}

export interface FundingDivergence {
  exchangeA: string;
  exchangeB: string;
  rateA: number;
  rateB: number;
  difference: number;
}

export class FundingMonitor {
  private config: Required<FundingAlertConfig>;
  private rates: Map<string, FundingRateEntry[]> = new Map();  // key = exchange:pair

  constructor(config?: FundingAlertConfig) {
    this.config = {
      highRateThreshold: config?.highRateThreshold ?? 0.001,
      negativeRateThreshold: config?.negativeRateThreshold ?? -0.001,
      divergenceThreshold: config?.divergenceThreshold ?? 0.0005,
    };
  }

  recordRate(entry: FundingRateEntry): void {
    const key = `${entry.exchange}:${entry.pair}`;
    let arr = this.rates.get(key);
    if (!arr) {
      arr = [];
      this.rates.set(key, arr);
    }
    arr.push(entry);
    // Keep last 100 entries per key
    if (arr.length > 100) {
      this.rates.set(key, arr.slice(-100));
    }
  }

  getLatestRate(exchange: string, pair: string): FundingRateEntry | undefined {
    const key = `${exchange}:${pair}`;
    const arr = this.rates.get(key);
    return arr && arr.length > 0 ? arr[arr.length - 1] : undefined;
  }

  getAllLatestRates(): FundingRateEntry[] {
    const result: FundingRateEntry[] = [];
    for (const arr of this.rates.values()) {
      if (arr.length > 0) result.push(arr[arr.length - 1]);
    }
    return result;
  }

  // Check for anomalous rates
  checkAlerts(pair: string): { isHigh: boolean; isNegative: boolean; divergence: FundingDivergence | null } {
    const allLatest = this.getAllLatestRates().filter(r => r.pair === pair);

    const isHigh = allLatest.some(r => r.rate >= this.config.highRateThreshold);
    const isNegative = allLatest.some(r => r.rate <= this.config.negativeRateThreshold);

    // Check cross-exchange divergence
    let divergence: FundingDivergence | null = null;
    if (allLatest.length >= 2) {
      for (let i = 0; i < allLatest.length; i++) {
        for (let j = i + 1; j < allLatest.length; j++) {
          const diff = Math.abs(allLatest[i].rate - allLatest[j].rate);
          if (diff >= this.config.divergenceThreshold) {
            divergence = {
              exchangeA: allLatest[i].exchange,
              exchangeB: allLatest[j].exchange,
              rateA: allLatest[i].rate,
              rateB: allLatest[j].rate,
              difference: diff,
            };
          }
        }
      }
    }

    return { isHigh, isNegative, divergence };
  }

  getHistory(exchange: string, pair: string): FundingRateEntry[] {
    return [...(this.rates.get(`${exchange}:${pair}`) ?? [])];
  }

  clear(): void {
    this.rates.clear();
  }
}
