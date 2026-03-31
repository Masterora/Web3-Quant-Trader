import { EventBus } from '../core/event-bus';
import { Events, TradePayload, PositionPayload } from '../core/events';

/**
 * Counter metric with labels.
 */
interface CounterEntry {
  labels: Record<string, string>;
  value: number;
}

/**
 * MetricsCollector - Listens to EventBus and collects trading metrics.
 * Produces Prometheus-format text output.
 */
export class MetricsCollector {
  // Counters: trades_total{side, pair, status}
  private tradeCounts: CounterEntry[] = [];

  // Gauges
  private portfolioValueUSD: number = 0;
  private drawdownPercent: number = 0;
  private openPositionsCount: number = 0;

  // Histogram: order_latency_seconds
  private latencyBuckets: number[] = [0.1, 0.5, 1, 2, 5, 10, 30];
  private latencyBucketCounts: number[];
  private latencySum: number = 0;
  private latencyCount: number = 0;

  private unsubscribers: (() => void)[] = [];

  constructor() {
    this.latencyBucketCounts = new Array(this.latencyBuckets.length).fill(0);
  }

  /**
   * Subscribe to EventBus events to auto-collect metrics.
   */
  subscribe(eventBus: EventBus): void {
    this.unsubscribers.push(
      eventBus.on(Events.TRADE_EXECUTED, (payload: TradePayload) => {
        this.recordTrade(payload.side, payload.pair, 'filled');
      }),
    );

    this.unsubscribers.push(
      eventBus.on(Events.TRADE_FAILED, (payload: TradePayload) => {
        this.recordTrade(payload.side, payload.pair, 'failed');
      }),
    );

    this.unsubscribers.push(
      eventBus.on(Events.POSITION_OPENED, (_payload: PositionPayload) => {
        this.openPositionsCount++;
      }),
    );

    this.unsubscribers.push(
      eventBus.on(Events.POSITION_CLOSED, (_payload: PositionPayload) => {
        this.openPositionsCount = Math.max(0, this.openPositionsCount - 1);
      }),
    );
  }

  /**
   * Unsubscribe from all EventBus events.
   */
  unsubscribe(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
  }

  /**
   * Record a trade.
   */
  recordTrade(side: string, pair: string, status: string): void {
    const existing = this.tradeCounts.find(
      e => e.labels.side === side && e.labels.pair === pair && e.labels.status === status,
    );
    if (existing) {
      existing.value++;
    } else {
      this.tradeCounts.push({
        labels: { side, pair, status },
        value: 1,
      });
    }
  }

  /**
   * Update the current portfolio value gauge.
   */
  updatePortfolioValue(value: number): void {
    this.portfolioValueUSD = value;
  }

  /**
   * Update the current drawdown percentage gauge.
   */
  updateDrawdown(pct: number): void {
    this.drawdownPercent = pct;
  }

  /**
   * Update the open positions count gauge.
   */
  updateOpenPositions(count: number): void {
    this.openPositionsCount = count;
  }

  /**
   * Record order execution latency in seconds.
   */
  recordOrderLatency(seconds: number): void {
    this.latencyCount++;
    this.latencySum += seconds;

    for (let i = 0; i < this.latencyBuckets.length; i++) {
      if (seconds <= this.latencyBuckets[i]) {
        this.latencyBucketCounts[i]++;
        break;
      }
    }
  }

  /**
   * Produce Prometheus text exposition format.
   */
  toPrometheus(): string {
    const lines: string[] = [];

    // trades_total counter
    lines.push('# HELP trades_total Total number of trades');
    lines.push('# TYPE trades_total counter');
    if (this.tradeCounts.length === 0) {
      lines.push('trades_total 0');
    } else {
      for (const entry of this.tradeCounts) {
        const labelStr = Object.entries(entry.labels)
          .map(([k, v]) => `${k}="${v}"`)
          .join(',');
        lines.push(`trades_total{${labelStr}} ${entry.value}`);
      }
    }

    lines.push('');

    // portfolio_value_usd gauge
    lines.push('# HELP portfolio_value_usd Current portfolio value in USD');
    lines.push('# TYPE portfolio_value_usd gauge');
    lines.push(`portfolio_value_usd ${this.portfolioValueUSD}`);

    lines.push('');

    // drawdown_percent gauge
    lines.push('# HELP drawdown_percent Current drawdown percentage');
    lines.push('# TYPE drawdown_percent gauge');
    lines.push(`drawdown_percent ${this.drawdownPercent}`);

    lines.push('');

    // open_positions gauge
    lines.push('# HELP open_positions Number of open positions');
    lines.push('# TYPE open_positions gauge');
    lines.push(`open_positions ${this.openPositionsCount}`);

    lines.push('');

    // order_latency_seconds histogram
    lines.push('# HELP order_latency_seconds Order execution latency');
    lines.push('# TYPE order_latency_seconds histogram');

    // Cumulative counts for buckets
    let cumulative = 0;
    for (let i = 0; i < this.latencyBuckets.length; i++) {
      cumulative += this.latencyBucketCounts[i];
      lines.push(`order_latency_seconds_bucket{le="${this.latencyBuckets[i]}"} ${cumulative}`);
    }
    lines.push(`order_latency_seconds_bucket{le="+Inf"} ${this.latencyCount}`);
    lines.push(`order_latency_seconds_sum ${this.latencySum}`);
    lines.push(`order_latency_seconds_count ${this.latencyCount}`);

    return lines.join('\n') + '\n';
  }

  /**
   * Reset all metrics (for testing).
   */
  reset(): void {
    this.tradeCounts = [];
    this.portfolioValueUSD = 0;
    this.drawdownPercent = 0;
    this.openPositionsCount = 0;
    this.latencyBucketCounts = new Array(this.latencyBuckets.length).fill(0);
    this.latencySum = 0;
    this.latencyCount = 0;
  }
}
