/**
 * Grafana Dashboard JSON Export
 *
 * Generates Grafana dashboard JSON models from panel configurations.
 * Panels reference Prometheus metrics exposed by MetricsCollector.
 */

export interface GrafanaPanelConfig {
  title: string;
  type: 'graph' | 'gauge' | 'stat' | 'table' | 'timeseries' | 'heatmap' | 'barchart';
  metric: string;           // Prometheus metric name or query
  description?: string;
  unit?: string;            // e.g., 'currencyUSD', 'percent', 'ms', 'short'
  thresholds?: Array<{ value: number; color: string }>;
  gridPos?: { x: number; y: number; w: number; h: number };
}

export interface GrafanaDashboardConfig {
  title?: string;
  description?: string;
  refresh?: string;      // e.g., '10s', '30s', '1m'
  timeFrom?: string;     // e.g., 'now-6h'
  timeTo?: string;       // e.g., 'now'
  datasource?: string;   // default 'Prometheus'
  tags?: string[];
}

export class GrafanaExporter {
  private datasource: string;

  constructor(datasource?: string) {
    this.datasource = datasource ?? 'Prometheus';
  }

  /**
   * Generate a complete Grafana dashboard JSON model.
   */
  generateDashboard(config?: GrafanaDashboardConfig): object {
    const panels = this.getDefaultPanels();
    const dashboard = {
      id: null,
      uid: null,
      title: config?.title ?? 'Web3 Quant Trader',
      description: config?.description ?? 'Auto-generated trading bot dashboard',
      tags: config?.tags ?? ['trading', 'quant', 'web3', 'auto-generated'],
      timezone: 'browser',
      editable: true,
      fiscalYearStartMonth: 0,
      graphTooltip: 1, // shared crosshair
      refresh: config?.refresh ?? '30s',
      schemaVersion: 39,
      time: {
        from: config?.timeFrom ?? 'now-6h',
        to: config?.timeTo ?? 'now',
      },
      panels: panels.map((p, i) => this.buildPanel(p, i)),
      templating: { list: [] },
      annotations: { list: [] },
      version: 1,
    };
    return dashboard;
  }

  /**
   * Generate a single Grafana panel JSON object.
   */
  buildPanel(config: GrafanaPanelConfig, index: number): object {
    const gridPos = config.gridPos ?? this.defaultGridPos(index);

    return {
      id: index + 1,
      title: config.title,
      description: config.description ?? '',
      type: config.type,
      datasource: { type: 'prometheus', uid: this.datasource },
      fieldConfig: {
        defaults: {
          unit: config.unit ?? 'short',
          thresholds: {
            mode: 'absolute',
            steps: this.buildThresholdSteps(config.thresholds),
          },
        },
        overrides: [],
      },
      gridPos,
      targets: [{
        expr: config.metric,
        legendFormat: config.title,
        refId: 'A',
        datasource: { type: 'prometheus', uid: this.datasource },
      }],
      options: this.buildOptions(config.type),
    };
  }

  /**
   * Get the default panel set representing standard trading bot metrics.
   * These reference Prometheus metrics from MetricsCollector.
   */
  getDefaultPanels(): GrafanaPanelConfig[] {
    return [
      {
        title: 'Portfolio Value',
        type: 'timeseries',
        metric: 'portfolio_total_value',
        unit: 'currencyUSD',
        description: 'Total portfolio value over time',
        gridPos: { x: 0, y: 0, w: 12, h: 8 },
      },
      {
        title: 'Drawdown',
        type: 'timeseries',
        metric: 'portfolio_drawdown_percent',
        unit: 'percent',
        description: 'Current drawdown from peak',
        thresholds: [
          { value: 0, color: 'green' },
          { value: 5, color: 'yellow' },
          { value: 10, color: 'orange' },
          { value: 20, color: 'red' },
        ],
        gridPos: { x: 12, y: 0, w: 12, h: 8 },
      },
      {
        title: 'Trade Latency',
        type: 'heatmap',
        metric: 'trade_execution_duration_ms',
        unit: 'ms',
        description: 'Trade execution latency distribution',
        gridPos: { x: 0, y: 8, w: 12, h: 8 },
      },
      {
        title: 'Strategy P&L',
        type: 'barchart',
        metric: 'strategy_pnl_total',
        unit: 'currencyUSD',
        description: 'P&L by strategy',
        gridPos: { x: 12, y: 8, w: 12, h: 8 },
      },
      {
        title: 'Win Rate',
        type: 'gauge',
        metric: 'strategy_win_rate',
        unit: 'percent',
        thresholds: [
          { value: 0, color: 'red' },
          { value: 40, color: 'yellow' },
          { value: 55, color: 'green' },
        ],
        description: 'Overall win rate percentage',
        gridPos: { x: 0, y: 16, w: 6, h: 6 },
      },
      {
        title: 'Active Positions',
        type: 'stat',
        metric: 'positions_active_count',
        description: 'Number of active positions',
        gridPos: { x: 6, y: 16, w: 6, h: 6 },
      },
      {
        title: 'Order Book Spread',
        type: 'timeseries',
        metric: 'orderbook_spread_bps',
        unit: 'short',
        description: 'Order book spread in basis points',
        gridPos: { x: 12, y: 16, w: 6, h: 6 },
      },
      {
        title: 'Funding Rate',
        type: 'timeseries',
        metric: 'funding_rate',
        unit: 'percent',
        description: 'Current funding rate',
        gridPos: { x: 18, y: 16, w: 6, h: 6 },
      },
      {
        title: 'System Health',
        type: 'stat',
        metric: 'system_uptime_seconds',
        unit: 's',
        description: 'System uptime',
        thresholds: [
          { value: 0, color: 'red' },
          { value: 60, color: 'yellow' },
          { value: 300, color: 'green' },
        ],
        gridPos: { x: 0, y: 22, w: 8, h: 6 },
      },
      {
        title: 'Trade Count',
        type: 'stat',
        metric: 'trades_total',
        description: 'Total trades executed',
        gridPos: { x: 8, y: 22, w: 8, h: 6 },
      },
      {
        title: 'Risk Alerts',
        type: 'stat',
        metric: 'risk_alerts_total',
        description: 'Total risk alerts triggered',
        thresholds: [
          { value: 0, color: 'green' },
          { value: 5, color: 'yellow' },
          { value: 10, color: 'red' },
        ],
        gridPos: { x: 16, y: 22, w: 8, h: 6 },
      },
    ];
  }

  /**
   * Export dashboard as a pretty-printed JSON string.
   */
  exportJSON(config?: GrafanaDashboardConfig): string {
    return JSON.stringify(this.generateDashboard(config), null, 2);
  }

  /**
   * Build a custom dashboard with specific panels instead of defaults.
   */
  buildCustomDashboard(panels: GrafanaPanelConfig[], config?: GrafanaDashboardConfig): object {
    const dashboard = this.generateDashboard(config);
    (dashboard as any).panels = panels.map((p, i) => this.buildPanel(p, i));
    return dashboard;
  }

  private defaultGridPos(index: number): { x: number; y: number; w: number; h: number } {
    const cols = 2;
    const row = Math.floor(index / cols);
    const col = index % cols;
    return { x: col * 12, y: row * 8, w: 12, h: 8 };
  }

  private buildThresholdSteps(thresholds?: Array<{ value: number; color: string }>): Array<{ value: number | null; color: string }> {
    if (!thresholds || thresholds.length === 0) {
      return [{ value: null, color: 'green' }];
    }
    // First step: base (value null) per Grafana convention
    const steps: Array<{ value: number | null; color: string }> = [
      { value: null, color: thresholds[0].color },
    ];
    for (let i = 1; i < thresholds.length; i++) {
      steps.push({ value: thresholds[i].value, color: thresholds[i].color });
    }
    return steps;
  }

  private buildOptions(type: string): object {
    switch (type) {
      case 'gauge':
        return { reduceOptions: { calcs: ['lastNotNull'] }, showThresholdLabels: false, showThresholdMarkers: true };
      case 'stat':
        return { reduceOptions: { calcs: ['lastNotNull'] }, colorMode: 'value', textMode: 'auto' };
      case 'heatmap':
        return { calculate: true, yAxis: { unit: 'ms' } };
      case 'barchart':
        return { orientation: 'horizontal', showValue: 'always' };
      default:
        return { tooltip: { mode: 'multi' }, legend: { displayMode: 'list', placement: 'bottom' } };
    }
  }
}
