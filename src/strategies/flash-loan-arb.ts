import { BaseStrategy } from './base-strategy';
import type { TradeSignal, Candle } from '../utils/types';

export interface ArbOpportunity {
  buyDex: string;
  sellDex: string;
  pair: string;
  buyPrice: number;
  sellPrice: number;
  spreadPercent: number;
  estimatedProfit: number;
  gasCostEstimate: number;
  netProfit: number;
  timestamp: number;
}

export interface FlashLoanArbConfig {
  minSpreadPercent?: number;     // default 0.5 (0.5%)
  minNetProfitUSD?: number;      // default 10
  maxTradeSize?: number;         // default 100000
  gasPriceGwei?: number;         // default 30
  gasLimit?: number;             // default 500000
  dexPrices?: Map<string, number>;  // injectable DEX prices for analysis
}

export class FlashLoanArbStrategy extends BaseStrategy {
  name = 'flash_loan_arb';
  private config: Required<FlashLoanArbConfig>;
  private dexPrices: Map<string, Map<string, number>> = new Map(); // dexName -> pair -> price
  private opportunities: ArbOpportunity[] = [];

  constructor(config?: FlashLoanArbConfig) {
    super();
    this.config = {
      minSpreadPercent: config?.minSpreadPercent ?? 0.5,
      minNetProfitUSD: config?.minNetProfitUSD ?? 10,
      maxTradeSize: config?.maxTradeSize ?? 100000,
      gasPriceGwei: config?.gasPriceGwei ?? 30,
      gasLimit: config?.gasLimit ?? 500000,
      dexPrices: config?.dexPrices ?? new Map(),
    };
  }

  getMinCandlesRequired(): number {
    return 1;
  }

  /** Set price from a specific DEX */
  setDexPrice(dexName: string, pair: string, price: number): void {
    if (!this.dexPrices.has(dexName)) {
      this.dexPrices.set(dexName, new Map());
    }
    this.dexPrices.get(dexName)!.set(pair, price);
  }

  /** Find the best arbitrage opportunity for a pair */
  findBestOpportunity(pair: string): ArbOpportunity | null {
    const prices: Array<{ dex: string; price: number }> = [];

    for (const [dex, pairPrices] of this.dexPrices) {
      const price = pairPrices.get(pair);
      if (price !== undefined && price > 0) {
        prices.push({ dex, price });
      }
    }

    if (prices.length < 2) return null;

    // Find min and max prices
    prices.sort((a, b) => a.price - b.price);
    const buyFrom = prices[0];                   // cheapest
    const sellTo = prices[prices.length - 1];    // most expensive

    const spreadPercent = ((sellTo.price - buyFrom.price) / buyFrom.price) * 100;

    if (spreadPercent < this.config.minSpreadPercent) return null;

    // Estimate profit
    const tradeSize = Math.min(this.config.maxTradeSize, 10000); // conservative default
    const grossProfit = (tradeSize / buyFrom.price) * (sellTo.price - buyFrom.price);

    // Gas cost estimate (ETH)
    const gasCostETH = (this.config.gasPriceGwei * this.config.gasLimit) / 1e9;
    // Assume ETH price from the pair (rough estimate) or use 2000 as fallback
    const ethPrice = pair.includes('ETH') ? buyFrom.price : 2000;
    const gasCostUSD = gasCostETH * ethPrice;

    const netProfit = grossProfit - gasCostUSD;

    if (netProfit < this.config.minNetProfitUSD) return null;

    return {
      buyDex: buyFrom.dex,
      sellDex: sellTo.dex,
      pair,
      buyPrice: buyFrom.price,
      sellPrice: sellTo.price,
      spreadPercent,
      estimatedProfit: grossProfit,
      gasCostEstimate: gasCostUSD,
      netProfit,
      timestamp: Date.now(),
    };
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    // Find arbitrage opportunity
    const opp = this.findBestOpportunity(pair);

    if (!opp) {
      return this.createSignal('HOLD', 0, pair, currentPrice, 'No profitable arb opportunity');
    }

    // Store opportunity
    this.opportunities.push(opp);
    if (this.opportunities.length > 100) {
      this.opportunities = this.opportunities.slice(-100);
    }

    // BUY signal = buy on cheap DEX (the arb should be executed atomically via flash loan)
    const strength = Math.min(opp.spreadPercent / 2, 1); // Scale strength
    const reason = `Flash arb: buy @${opp.buyDex} $${opp.buyPrice.toFixed(2)}, sell @${opp.sellDex} $${opp.sellPrice.toFixed(2)}, spread ${opp.spreadPercent.toFixed(2)}%, net $${opp.netProfit.toFixed(2)}`;

    return this.createSignal('BUY', strength, pair, currentPrice, reason);
  }

  getOpportunities(): ArbOpportunity[] {
    return [...this.opportunities];
  }

  clearPrices(): void {
    this.dexPrices.clear();
  }
}
