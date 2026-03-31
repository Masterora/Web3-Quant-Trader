import { describe, it, expect, beforeEach } from 'vitest';
import { GrafanaExporter, GrafanaPanelConfig, GrafanaDashboardConfig } from '../observability/grafana-export';

describe('GrafanaExporter', () => {
  let exporter: GrafanaExporter;

  beforeEach(() => {
    exporter = new GrafanaExporter();
  });

  describe('generateDashboard', () => {
    it('returns valid dashboard structure', () => {
      const dashboard = exporter.generateDashboard() as any;
      expect(dashboard).toHaveProperty('id', null);
      expect(dashboard).toHaveProperty('uid', null);
      expect(dashboard).toHaveProperty('title');
      expect(dashboard).toHaveProperty('panels');
      expect(dashboard).toHaveProperty('schemaVersion', 39);
      expect(dashboard).toHaveProperty('time');
      expect(dashboard).toHaveProperty('templating');
      expect(dashboard).toHaveProperty('annotations');
      expect(dashboard).toHaveProperty('version', 1);
    });

    it('has correct title and description', () => {
      const dashboard = exporter.generateDashboard() as any;
      expect(dashboard.title).toBe('Web3 Quant Trader');
      expect(dashboard.description).toBe('Auto-generated trading bot dashboard');
    });

    it('includes default panels', () => {
      const dashboard = exporter.generateDashboard() as any;
      expect(Array.isArray(dashboard.panels)).toBe(true);
      expect(dashboard.panels.length).toBe(11);
    });

    it('has correct refresh interval', () => {
      const dashboard = exporter.generateDashboard() as any;
      expect(dashboard.refresh).toBe('30s');
    });

    it('has correct time range', () => {
      const dashboard = exporter.generateDashboard() as any;
      expect(dashboard.time.from).toBe('now-6h');
      expect(dashboard.time.to).toBe('now');
    });

    it('custom config overrides defaults', () => {
      const config: GrafanaDashboardConfig = {
        title: 'Custom Dashboard',
        description: 'My custom dashboard',
        refresh: '10s',
        timeFrom: 'now-1h',
        timeTo: 'now-5m',
        datasource: 'MyProm',
        tags: ['custom'],
      };
      const dashboard = exporter.generateDashboard(config) as any;
      expect(dashboard.title).toBe('Custom Dashboard');
      expect(dashboard.description).toBe('My custom dashboard');
      expect(dashboard.refresh).toBe('10s');
      expect(dashboard.time.from).toBe('now-1h');
      expect(dashboard.time.to).toBe('now-5m');
      expect(dashboard.tags).toEqual(['custom']);
    });

    it('includes tags', () => {
      const dashboard = exporter.generateDashboard() as any;
      expect(dashboard.tags).toEqual(['trading', 'quant', 'web3', 'auto-generated']);
    });
  });

  describe('getDefaultPanels', () => {
    it('returns 11 panels', () => {
      const panels = exporter.getDefaultPanels();
      expect(panels).toHaveLength(11);
    });

    it('includes portfolio value panel', () => {
      const panels = exporter.getDefaultPanels();
      const portfolio = panels.find(p => p.title === 'Portfolio Value');
      expect(portfolio).toBeDefined();
      expect(portfolio!.type).toBe('timeseries');
      expect(portfolio!.metric).toBe('portfolio_total_value');
      expect(portfolio!.unit).toBe('currencyUSD');
    });

    it('includes drawdown panel', () => {
      const panels = exporter.getDefaultPanels();
      const drawdown = panels.find(p => p.title === 'Drawdown');
      expect(drawdown).toBeDefined();
      expect(drawdown!.type).toBe('timeseries');
      expect(drawdown!.metric).toBe('portfolio_drawdown_percent');
      expect(drawdown!.unit).toBe('percent');
      expect(drawdown!.thresholds).toBeDefined();
      expect(drawdown!.thresholds!.length).toBe(4);
    });
  });

  describe('buildPanel', () => {
    it('has correct datasource', () => {
      const config: GrafanaPanelConfig = {
        title: 'Test Panel',
        type: 'timeseries',
        metric: 'test_metric',
      };
      const panel = exporter.buildPanel(config, 0) as any;
      expect(panel.datasource).toEqual({ type: 'prometheus', uid: 'Prometheus' });
    });

    it('uses custom datasource when provided', () => {
      const customExporter = new GrafanaExporter('custom-ds');
      const config: GrafanaPanelConfig = {
        title: 'Test Panel',
        type: 'stat',
        metric: 'test_metric',
      };
      const panel = customExporter.buildPanel(config, 0) as any;
      expect(panel.datasource.uid).toBe('custom-ds');
      expect(panel.targets[0].datasource.uid).toBe('custom-ds');
    });

    it('includes metric in targets', () => {
      const config: GrafanaPanelConfig = {
        title: 'Test Panel',
        type: 'timeseries',
        metric: 'my_custom_metric',
      };
      const panel = exporter.buildPanel(config, 0) as any;
      expect(panel.targets).toHaveLength(1);
      expect(panel.targets[0].expr).toBe('my_custom_metric');
      expect(panel.targets[0].refId).toBe('A');
      expect(panel.targets[0].legendFormat).toBe('Test Panel');
    });

    it('applies thresholds', () => {
      const config: GrafanaPanelConfig = {
        title: 'Threshold Panel',
        type: 'gauge',
        metric: 'some_metric',
        thresholds: [
          { value: 0, color: 'green' },
          { value: 50, color: 'yellow' },
          { value: 80, color: 'red' },
        ],
      };
      const panel = exporter.buildPanel(config, 0) as any;
      const steps = panel.fieldConfig.defaults.thresholds.steps;
      expect(steps).toHaveLength(3);
      // First step has null value (Grafana convention for base)
      expect(steps[0]).toEqual({ value: null, color: 'green' });
      expect(steps[1]).toEqual({ value: 50, color: 'yellow' });
      expect(steps[2]).toEqual({ value: 80, color: 'red' });
    });

    it('applies grid position', () => {
      const config: GrafanaPanelConfig = {
        title: 'Positioned Panel',
        type: 'stat',
        metric: 'test_metric',
        gridPos: { x: 6, y: 12, w: 8, h: 4 },
      };
      const panel = exporter.buildPanel(config, 0) as any;
      expect(panel.gridPos).toEqual({ x: 6, y: 12, w: 8, h: 4 });
    });

    it('uses default grid position when not specified', () => {
      const config: GrafanaPanelConfig = {
        title: 'No Grid Panel',
        type: 'stat',
        metric: 'test_metric',
      };
      // index 0 => col=0, row=0 => x=0, y=0, w=12, h=8
      const panel0 = exporter.buildPanel(config, 0) as any;
      expect(panel0.gridPos).toEqual({ x: 0, y: 0, w: 12, h: 8 });

      // index 1 => col=1, row=0 => x=12, y=0
      const panel1 = exporter.buildPanel(config, 1) as any;
      expect(panel1.gridPos).toEqual({ x: 12, y: 0, w: 12, h: 8 });

      // index 2 => col=0, row=1 => x=0, y=8
      const panel2 = exporter.buildPanel(config, 2) as any;
      expect(panel2.gridPos).toEqual({ x: 0, y: 8, w: 12, h: 8 });
    });

    it('different types produce different options', () => {
      const types: Array<GrafanaPanelConfig['type']> = ['gauge', 'stat', 'heatmap', 'barchart', 'timeseries'];
      const optionsSet = types.map(type => {
        const panel = exporter.buildPanel({ title: 'T', type, metric: 'm' }, 0) as any;
        return JSON.stringify(panel.options);
      });
      // Each type should produce a distinct options object
      const unique = new Set(optionsSet);
      expect(unique.size).toBe(types.length);
    });

    it('applies default threshold when none provided', () => {
      const config: GrafanaPanelConfig = {
        title: 'No Threshold Panel',
        type: 'stat',
        metric: 'test_metric',
      };
      const panel = exporter.buildPanel(config, 0) as any;
      const steps = panel.fieldConfig.defaults.thresholds.steps;
      expect(steps).toEqual([{ value: null, color: 'green' }]);
    });
  });

  describe('exportJSON', () => {
    it('returns valid JSON string', () => {
      const json = exporter.exportJSON();
      expect(typeof json).toBe('string');
      expect(() => JSON.parse(json)).not.toThrow();
    });

    it('can be parsed back to object', () => {
      const json = exporter.exportJSON();
      const parsed = JSON.parse(json);
      expect(parsed.title).toBe('Web3 Quant Trader');
      expect(parsed.panels).toHaveLength(11);
      expect(parsed.schemaVersion).toBe(39);
    });
  });

  describe('buildCustomDashboard', () => {
    it('uses provided panels', () => {
      const customPanels: GrafanaPanelConfig[] = [
        { title: 'Custom Panel A', type: 'stat', metric: 'metric_a' },
        { title: 'Custom Panel B', type: 'gauge', metric: 'metric_b', unit: 'percent' },
      ];
      const dashboard = exporter.buildCustomDashboard(customPanels) as any;
      expect(dashboard.panels).toHaveLength(2);
      expect(dashboard.panels[0].title).toBe('Custom Panel A');
      expect(dashboard.panels[1].title).toBe('Custom Panel B');
      // Still has the standard dashboard envelope
      expect(dashboard.title).toBe('Web3 Quant Trader');
      expect(dashboard.schemaVersion).toBe(39);
    });

    it('accepts custom dashboard config alongside custom panels', () => {
      const customPanels: GrafanaPanelConfig[] = [
        { title: 'Only Panel', type: 'table', metric: 'tbl_metric' },
      ];
      const config: GrafanaDashboardConfig = {
        title: 'Minimal Dashboard',
        refresh: '5s',
      };
      const dashboard = exporter.buildCustomDashboard(customPanels, config) as any;
      expect(dashboard.title).toBe('Minimal Dashboard');
      expect(dashboard.refresh).toBe('5s');
      expect(dashboard.panels).toHaveLength(1);
      expect(dashboard.panels[0].title).toBe('Only Panel');
    });
  });
});
