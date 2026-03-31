export interface Tick {
  price: number;
  volume: number;
  timestamp: number;
  side: 'buy' | 'sell';
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
}

export interface OrderBookSnapshot {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  timestamp: number;
}

export interface TickSignal {
  signal: 'BUY' | 'SELL' | 'HOLD';
  strength: number;
  reason: string;
  timestamp: number;
}

export interface TickFrameworkConfig {
  tickWindowSize?: number;         // default 100
  imbalanceThreshold?: number;     // default 0.6 (60% imbalance triggers signal)
  volumeSpikeMultiplier?: number;  // default 3.0
}

/**
 * Tick-level High Frequency Framework
 *
 * Analyzes real-time tick data and order book snapshots to detect
 * micro-structure signals: order book imbalance, trade flow imbalance,
 * and volume spikes.
 */
export class TickFramework {
  private config: Required<TickFrameworkConfig>;
  private ticks: Tick[] = [];
  private lastOrderBook: OrderBookSnapshot | null = null;

  constructor(config?: TickFrameworkConfig) {
    this.config = {
      tickWindowSize: config?.tickWindowSize ?? 100,
      imbalanceThreshold: config?.imbalanceThreshold ?? 0.6,
      volumeSpikeMultiplier: config?.volumeSpikeMultiplier ?? 3.0,
    };
  }

  addTick(tick: Tick): void {
    this.ticks.push(tick);
    if (this.ticks.length > this.config.tickWindowSize) {
      this.ticks = this.ticks.slice(-this.config.tickWindowSize);
    }
  }

  updateOrderBook(snapshot: OrderBookSnapshot): void {
    this.lastOrderBook = snapshot;
  }

  /** Calculate order book imbalance: (bidVolume - askVolume) / (bidVolume + askVolume) */
  getOrderBookImbalance(): number {
    if (!this.lastOrderBook) return 0;
    const bidVol = this.lastOrderBook.bids.reduce((s, l) => s + l.quantity, 0);
    const askVol = this.lastOrderBook.asks.reduce((s, l) => s + l.quantity, 0);
    const total = bidVol + askVol;
    if (total === 0) return 0;
    return (bidVol - askVol) / total;
  }

  /** Detect volume spikes: recent avg volume >= volumeSpikeMultiplier * historical avg */
  hasVolumeSpike(): boolean {
    if (this.ticks.length < 20) return false;
    const recentTicks = this.ticks.slice(-5);
    const olderTicks = this.ticks.slice(0, -5);
    const recentVol = recentTicks.reduce((s, t) => s + t.volume, 0) / recentTicks.length;
    const avgVol = olderTicks.reduce((s, t) => s + t.volume, 0) / olderTicks.length;
    if (avgVol === 0) return false;
    return recentVol / avgVol >= this.config.volumeSpikeMultiplier;
  }

  /** Get tick-based trade flow imbalance: (buyVol - sellVol) / totalVol */
  getTradeFlowImbalance(): number {
    if (this.ticks.length === 0) return 0;
    const buyVol = this.ticks.filter(t => t.side === 'buy').reduce((s, t) => s + t.volume, 0);
    const sellVol = this.ticks.filter(t => t.side === 'sell').reduce((s, t) => s + t.volume, 0);
    const total = buyVol + sellVol;
    if (total === 0) return 0;
    return (buyVol - sellVol) / total;
  }

  /** Combine order book imbalance, trade flow, and volume spike into a composite signal */
  analyze(): TickSignal {
    const obImbalance = this.getOrderBookImbalance();
    const flowImbalance = this.getTradeFlowImbalance();
    const volumeSpike = this.hasVolumeSpike();

    // Combine signals with equal weight
    const composite = obImbalance * 0.5 + flowImbalance * 0.5;

    // Volume spike amplifies the signal
    const amplifiedComposite = volumeSpike ? composite * 1.5 : composite;
    const clamped = Math.max(-1, Math.min(1, amplifiedComposite));

    if (Math.abs(clamped) < this.config.imbalanceThreshold * 0.5) {
      return {
        signal: 'HOLD',
        strength: Math.abs(clamped),
        reason: 'No significant imbalance',
        timestamp: Date.now(),
      };
    }

    if (clamped > 0) {
      return {
        signal: 'BUY',
        strength: Math.abs(clamped),
        reason: `Buy pressure: OB=${obImbalance.toFixed(2)}, flow=${flowImbalance.toFixed(2)}${volumeSpike ? ', SPIKE' : ''}`,
        timestamp: Date.now(),
      };
    }

    return {
      signal: 'SELL',
      strength: Math.abs(clamped),
      reason: `Sell pressure: OB=${obImbalance.toFixed(2)}, flow=${flowImbalance.toFixed(2)}${volumeSpike ? ', SPIKE' : ''}`,
      timestamp: Date.now(),
    };
  }

  getTickCount(): number {
    return this.ticks.length;
  }

  clearTicks(): void {
    this.ticks = [];
    this.lastOrderBook = null;
  }
}
