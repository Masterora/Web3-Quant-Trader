import type { EventBus } from '../core/event-bus';
import type { VaRCalculator, PositionForVaR, VaRResult } from './var-calculator';
import type { PortfolioAnalyticsCalculator, PortfolioAnalytics } from './portfolio-analytics';

export interface RiskAnalyticsConfig {
  updateIntervalMs?: number;  // default 60000 (60s)
  enabled?: boolean;          // default true
}

export interface AnalyticsDataInput {
  dailyReturns: number[];
  equityCurve: number[];
  tradePnls: number[];
}

export interface RiskAnalyticsSnapshot {
  timestamp: number;
  var: VaRResult | null;
  analytics: PortfolioAnalytics | null;
  positions: PositionForVaR[];
}

export class RiskAnalyticsService {
  private config: Required<RiskAnalyticsConfig>;
  private varCalculator: VaRCalculator;
  private portfolioAnalytics: PortfolioAnalyticsCalculator;
  private eventBus?: EventBus;
  private timer: ReturnType<typeof setInterval> | null = null;
  private latestSnapshot: RiskAnalyticsSnapshot | null = null;
  private positionProvider: (() => PositionForVaR[]) | null = null;
  private analyticsDataProvider: (() => AnalyticsDataInput) | null = null;

  constructor(params: {
    varCalculator: VaRCalculator;
    portfolioAnalytics: PortfolioAnalyticsCalculator;
    eventBus?: EventBus;
    config?: RiskAnalyticsConfig;
  }) {
    this.varCalculator = params.varCalculator;
    this.portfolioAnalytics = params.portfolioAnalytics;
    this.eventBus = params.eventBus;
    this.config = {
      updateIntervalMs: params.config?.updateIntervalMs ?? 60000,
      enabled: params.config?.enabled ?? true,
    };
  }

  /** Set data provider for positions (used for VaR calculation) */
  setPositionProvider(fn: () => PositionForVaR[]): void {
    this.positionProvider = fn;
  }

  /** Set data provider for portfolio analytics (dailyReturns, equityCurve, tradePnls) */
  setAnalyticsDataProvider(fn: () => AnalyticsDataInput): void {
    this.analyticsDataProvider = fn;
  }

  /** Start periodic calculation */
  start(): void {
    if (!this.config.enabled || this.timer) return;

    // Run immediately
    this.update();

    // Then periodically
    this.timer = setInterval(() => this.update(), this.config.updateIntervalMs);
  }

  /** Stop periodic calculation */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Manual trigger — run one calculation cycle */
  update(): void {
    const positions = this.positionProvider?.() ?? [];
    const analyticsData = this.analyticsDataProvider?.();

    let varResult: VaRResult | null = null;
    let analyticsResult: PortfolioAnalytics | null = null;

    // Calculate VaR if we have positions
    if (positions.length > 0) {
      try {
        varResult = this.varCalculator.calculate(positions);
      } catch {
        // Ignore calculation errors
      }
    }

    // Calculate portfolio analytics if we have data
    if (analyticsData && analyticsData.dailyReturns.length > 0) {
      try {
        analyticsResult = this.portfolioAnalytics.calculate(
          analyticsData.dailyReturns,
          analyticsData.equityCurve,
          analyticsData.tradePnls,
        );
      } catch {
        // Ignore calculation errors
      }
    }

    this.latestSnapshot = {
      timestamp: Date.now(),
      var: varResult,
      analytics: analyticsResult,
      positions,
    };

    // Broadcast via EventBus (fire-and-forget since update is synchronous)
    if (this.eventBus) {
      this.eventBus.emitSync('risk:analytics:updated', this.latestSnapshot);
    }
  }

  /** Get the most recent snapshot */
  getLatest(): RiskAnalyticsSnapshot | null {
    return this.latestSnapshot;
  }

  /** Whether the periodic timer is active */
  isRunning(): boolean {
    return this.timer !== null;
  }
}
