import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { getLogger } from '../utils/logger';
import { getConfig } from '../config';
import { TradingEngine } from '../engine/trading-engine';
import { getRecentTrades, getOpenPositions, getRecentSignals, getSnapshots, getDailyStats, getCandles } from '../data/database';
import { BacktestEngine, WalkForwardEngine, ParameterOptimizer } from '../backtest';
import type { WalkForwardConfig, OptimizerConfig } from '../backtest';
import { Events, TradePayload, SignalPayload, RiskAlertPayload, OrderEventPayload, PositionPayload } from '../core/events';
import { MetricsCollector } from './metrics-collector';
import { createHealthRouter } from './health';
import type { WsEvent } from '../shared/types';

/**
 * 内嵌 Web Dashboard - 实时监控面板
 */
export class Dashboard {
  private app = express();
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private engine: TradingEngine;
  private logger = getLogger();
  private wsClients: Set<WebSocket> = new Set();
  private broadcastTimer: NodeJS.Timeout | null = null;
  private metricsCollector: MetricsCollector;
  private eventUnsubscribers: (() => void)[] = [];

  constructor(engine: TradingEngine) {
    this.engine = engine;
    this.metricsCollector = new MetricsCollector();
    this.setupRoutes();

    // Subscribe metrics collector to EventBus if available
    const eventBus = this.engine.getEventBus();
    if (eventBus) {
      this.metricsCollector.subscribe(eventBus);
    }
  }

  getMetricsCollector(): MetricsCollector {
    return this.metricsCollector;
  }

  /**
   * Returns the WebSocketServer instance (used by WsNotificationChannel).
   */
  getWss(): WebSocketServer | null {
    return this.wss;
  }

  /**
   * Returns the set of connected WebSocket clients.
   */
  getWsClients(): Set<WebSocket> {
    return this.wsClients;
  }

  /**
   * Broadcast a typed WsEvent to all connected clients.
   */
  broadcastEvent(event: WsEvent): void {
    const data = JSON.stringify(event);
    for (const ws of this.wsClients) {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      } catch { this.wsClients.delete(ws); }
    }
  }

  async start(): Promise<void> {
    const config = getConfig();
    if (!config.dashboard.enabled) return;

    const port = config.dashboard.port || parseInt(process.env.DASHBOARD_PORT || '3088');

    this.server = http.createServer(this.app);
    this.wss = new WebSocketServer({ server: this.server });

    this.wss.on('connection', (ws) => {
      this.wsClients.add(ws);
      this.logger.debug(`Dashboard client connected (total: ${this.wsClients.size})`);

      ws.on('close', () => {
        this.wsClients.delete(ws);
      });

      // Send initial data
      this.sendFullState(ws);
    });

    // Broadcast full state periodically (every 30s)
    this.broadcastTimer = setInterval(() => this.broadcast(), 30_000);

    // Wire EventBus to WebSocket for granular real-time push
    const eventBus = this.engine.getEventBus();
    if (eventBus) {
      this.eventUnsubscribers.push(
        eventBus.on(Events.TRADE_EXECUTED, (payload: TradePayload) => {
          this.broadcastEvent({
            type: 'trade',
            trade: {
              id: payload.id,
              pair: payload.pair,
              side: payload.side,
              price: payload.price,
              amount: payload.amount,
              valueUSD: payload.valueUSD,
              strategy: payload.strategy,
              txHash: payload.txHash,
            },
          });
        }),
      );

      this.eventUnsubscribers.push(
        eventBus.on(Events.SIGNAL_GENERATED, (payload: SignalPayload) => {
          this.broadcastEvent({
            type: 'signal',
            signal: {
              signal: payload.signal,
              strength: payload.strength,
              strategy: payload.strategy,
              pair: payload.pair,
              price: payload.price,
              timestamp: Date.now(),
              reason: payload.reason,
            },
          });
        }),
      );

      this.eventUnsubscribers.push(
        eventBus.on(Events.RISK_ALERT, (payload: RiskAlertPayload) => {
          this.broadcastEvent({
            type: 'risk_alert',
            level: payload.type,
            message: payload.message,
            timestamp: Date.now(),
          });
        }),
      );

      // Order lifecycle events
      const orderEvents = [
        Events.ORDER_CREATED,
        Events.ORDER_SUBMITTED,
        Events.ORDER_FILLED,
        Events.ORDER_FAILED,
        Events.ORDER_CANCELLED,
        Events.ORDER_EXPIRED,
      ];

      for (const orderEvent of orderEvents) {
        this.eventUnsubscribers.push(
          eventBus.on(orderEvent, (payload: OrderEventPayload) => {
            this.broadcastEvent({
              type: 'order',
              orderId: payload.orderId,
              status: payload.status,
              details: {
                pair: payload.pair,
                side: payload.side,
                type: payload.type,
                price: payload.price,
                amount: payload.amount,
                filledAmount: payload.filledAmount,
                timestamp: payload.timestamp,
              },
            });
          }),
        );
      }

      // Position lifecycle events
      this.eventUnsubscribers.push(
        eventBus.on(Events.POSITION_OPENED, (payload: PositionPayload) => {
          this.broadcastEvent({
            type: 'position',
            action: 'opened',
            position: {
              id: payload.id,
              pair: payload.pair,
              side: payload.side,
              entryPrice: payload.entryPrice,
              currentPrice: payload.currentPrice,
              amount: payload.amount,
              pnlPercent: payload.pnlPercent,
              reason: payload.reason,
            },
          });
        }),
      );

      this.eventUnsubscribers.push(
        eventBus.on(Events.POSITION_CLOSED, (payload: PositionPayload) => {
          this.broadcastEvent({
            type: 'position',
            action: 'closed',
            position: {
              id: payload.id,
              pair: payload.pair,
              side: payload.side,
              entryPrice: payload.entryPrice,
              currentPrice: payload.currentPrice,
              amount: payload.amount,
              pnlPercent: payload.pnlPercent,
              reason: payload.reason,
            },
          });
        }),
      );

      this.eventUnsubscribers.push(
        eventBus.on(Events.POSITION_UPDATED, (payload: PositionPayload) => {
          this.broadcastEvent({
            type: 'position',
            action: 'updated',
            position: {
              id: payload.id,
              pair: payload.pair,
              side: payload.side,
              entryPrice: payload.entryPrice,
              currentPrice: payload.currentPrice,
              amount: payload.amount,
              pnlPercent: payload.pnlPercent,
              reason: payload.reason,
            },
          });
        }),
      );
    }

    this.server.listen(port, () => {
      this.logger.info(`Dashboard running at http://localhost:${port}`);
    });
  }

  stop(): void {
    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    for (const unsub of this.eventUnsubscribers) unsub();
    this.eventUnsubscribers = [];
    for (const ws of this.wsClients) ws.close();
    this.wss?.close();
    this.server?.close();
  }

  private setupRoutes(): void {
    // Mount health and metrics endpoints (no auth required)
    const healthRouter = createHealthRouter(this.metricsCollector);
    this.app.use(healthRouter);

    // Simple password auth middleware
    const password = process.env.DASHBOARD_PASSWORD;
    if (password) {
      this.app.use((req, res, next) => {
        const auth = req.query.key || req.headers['x-api-key'];
        if (auth !== password) {
          // Allow static page access but check cookie
          const cookie = req.headers.cookie || '';
          if (cookie.includes(`auth=${password}`)) {
            return next();
          }
          // Check if this is the login attempt
          if (req.query.key === password) {
            res.setHeader('Set-Cookie', `auth=${password}; Path=/; HttpOnly; SameSite=Strict`);
            return next();
          }
          if (req.path.startsWith('/api/')) {
            return res.status(401).json({ error: 'Unauthorized. Pass ?key=PASSWORD or x-api-key header.' });
          }
        }
        next();
      });
    }

    // API
    this.app.get('/api/status', (_, res) => {
      res.json(this.getStatus());
    });

    this.app.get('/api/trades', (_, res) => {
      res.json(getRecentTrades(200));
    });

    this.app.get('/api/trades/:pair', (req, res) => {
      res.json(getRecentTrades(200, req.params.pair));
    });

    this.app.get('/api/positions', (_, res) => {
      res.json(getOpenPositions());
    });

    this.app.get('/api/signals', (_, res) => {
      res.json(getRecentSignals(200));
    });

    this.app.get('/api/snapshots', (_, res) => {
      res.json(getSnapshots(500));
    });

    this.app.get('/api/daily-stats', (_, res) => {
      res.json(getDailyStats(90));
    });

    this.app.get('/api/candles/:pair/:interval', (req, res) => {
      const candles = getCandles(req.params.pair, req.params.interval, 500);
      res.json(candles);
    });

    // v2: Strategy management endpoints
    this.app.get('/api/strategies', (_, res) => {
      const registry = this.engine.getStrategyRegistry();
      if (registry) {
        res.json({
          available: registry.list(),
          active: Array.from(this.engine.getStrategies().keys()),
        });
      } else {
        res.json({
          available: Array.from(this.engine.getStrategies().keys()),
          active: Array.from(this.engine.getStrategies().keys()),
        });
      }
    });

    // v2: Config endpoint
    this.app.get('/api/config', (_, res) => {
      const cfg = getConfig();
      // Return a safe subset of config (no secrets)
      res.json({
        mode: cfg.mode,
        tradingPairs: cfg.tradingPairs.map(p => ({
          name: p.name, enabled: p.enabled, strategy: p.strategy,
          network: p.network, dex: p.dex,
          minTradeAmount: p.minTradeAmount, maxTradeAmount: p.maxTradeAmount,
        })),
        riskManagement: cfg.riskManagement,
        strategies: cfg.strategies,
        dataCollection: cfg.dataCollection,
        dashboard: cfg.dashboard,
      });
    });

    // v2: Backtest endpoint
    this.app.use(express.json());
    this.app.post('/api/backtest', async (req, res) => {
      try {
        const { pair, strategy: strategyName, days = 30, initialCapital = 10000 } = req.body;

        if (!pair || !strategyName) {
          return res.status(400).json({ error: 'pair and strategy are required' });
        }

        // Get strategy instance
        const registry = this.engine.getStrategyRegistry();
        const strategies = this.engine.getStrategies();
        const strategy = registry?.has(strategyName) ? registry.get(strategyName) : strategies.get(strategyName);

        if (!strategy) {
          return res.status(400).json({ error: `Unknown strategy: ${strategyName}` });
        }

        // Load candle data
        const candles = getCandles(pair, '15m', days * 96); // ~96 candles per day for 15m
        if (candles.length < strategy.getMinCandlesRequired()) {
          return res.status(400).json({ error: `Insufficient candle data: ${candles.length} (need ${strategy.getMinCandlesRequired()})` });
        }

        const candleMap = new Map([[pair, candles]]);
        const backtestEngine = new BacktestEngine();
        const result = await backtestEngine.run(candleMap, strategy, {
          startDate: candles[0].timestamp,
          endDate: candles[candles.length - 1].timestamp,
          initialCapital,
          pairs: [pair],
          strategy: strategyName,
        });

        res.json({
          metrics: result.metrics,
          trades: result.trades.length,
          equityCurve: result.equityCurve,
        });
      } catch (err) {
        this.logger.error(`Backtest API error: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    });

    // v3: Walk-Forward Analysis endpoint
    this.app.post('/api/walk-forward', async (req, res) => {
      try {
        const {
          pair,
          strategy: strategyName,
          trainDays = 60,
          testDays = 20,
          stepDays = 10,
          initialCapital = 10000,
        } = req.body;

        if (!pair || !strategyName) {
          return res.status(400).json({ error: 'pair and strategy are required' });
        }

        const registry = this.engine.getStrategyRegistry();
        const strategies = this.engine.getStrategies();
        const strategy = registry?.has(strategyName) ? registry.get(strategyName) : strategies.get(strategyName);

        if (!strategy) {
          return res.status(400).json({ error: `Unknown strategy: ${strategyName}` });
        }

        const totalDays = trainDays + testDays + stepDays * 5; // load enough data
        const candles = getCandles(pair, '15m', totalDays * 96);
        if (candles.length < strategy.getMinCandlesRequired()) {
          return res.status(400).json({ error: `Insufficient candle data: ${candles.length} (need ${strategy.getMinCandlesRequired()})` });
        }

        const wfConfig: WalkForwardConfig = {
          trainDays,
          testDays,
          stepDays,
          strategy: strategyName,
          pair,
          initialCapital,
        };

        const wfEngine = new WalkForwardEngine();
        const result = await wfEngine.run(candles, strategy, wfConfig);

        res.json(result);
      } catch (err) {
        this.logger.error(`Walk-forward API error: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    });

    // v3: Parameter Optimization endpoint
    this.app.post('/api/optimize', async (req, res) => {
      try {
        const {
          pair,
          strategy: strategyName,
          days = 30,
          initialCapital = 10000,
          parameters,
          objective = 'sharpe',
        } = req.body;

        if (!pair || !strategyName) {
          return res.status(400).json({ error: 'pair and strategy are required' });
        }

        if (!parameters || !Array.isArray(parameters) || parameters.length === 0) {
          return res.status(400).json({ error: 'parameters array is required' });
        }

        const registry = this.engine.getStrategyRegistry();
        const strategies = this.engine.getStrategies();
        const strategy = registry?.has(strategyName) ? registry.get(strategyName) : strategies.get(strategyName);

        if (!strategy) {
          return res.status(400).json({ error: `Unknown strategy: ${strategyName}` });
        }

        const candles = getCandles(pair, '15m', days * 96);
        if (candles.length < strategy.getMinCandlesRequired()) {
          return res.status(400).json({ error: `Insufficient candle data: ${candles.length} (need ${strategy.getMinCandlesRequired()})` });
        }

        const optConfig: OptimizerConfig = {
          strategy: strategyName,
          pair,
          days,
          initialCapital,
          parameters,
          objective,
        };

        const optimizer = new ParameterOptimizer();
        const result = await optimizer.run(candles, strategy, optConfig);

        res.json(result);
      } catch (err) {
        this.logger.error(`Optimizer API error: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    });

    // Main page
    // Serve built Vite dashboard (SPA) if it exists, otherwise fall back to embedded HTML
    const distDir = path.resolve(__dirname, '../../dist/dashboard');
    const distIndex = path.join(distDir, 'index.html');

    if (fs.existsSync(distIndex)) {
      // Serve static assets from the Vite build output
      this.app.use(express.static(distDir, { index: false }));

      // SPA fallback: serve index.html for any non-API, non-static route
      this.app.get('*', (req, res) => {
        // Don't intercept API routes (already handled above)
        if (req.path.startsWith('/api/') || req.path.startsWith('/health') || req.path.startsWith('/metrics')) {
          return res.status(404).json({ error: 'Not found' });
        }
        res.sendFile(distIndex);
      });
    } else {
      // Fallback: serve embedded HTML dashboard
      this.app.get('/', (_, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.send(DASHBOARD_HTML);
      });
    }
  }

  private getStatus(): any {
    const prices: Record<string, number> = {};
    for (const [pair, price] of this.engine.getPriceFeed().getAllPrices()) {
      prices[pair] = price;
    }

    const signals: Record<string, any> = {};
    for (const [pair, signal] of this.engine.getLastSignals()) {
      signals[pair] = signal;
    }

    return {
      running: this.engine.isActive(),
      mode: getConfig().mode,
      uptime: this.engine.getUptime(),
      prices,
      signals,
      positions: getOpenPositions(),
      recentTrades: getRecentTrades(20),
      snapshot: this.engine.getPortfolioManager().getLatestSnapshot(),
    };
  }

  private sendFullState(ws: WebSocket): void {
    try {
      ws.send(JSON.stringify({ type: 'full', data: this.getStatus() }));
    } catch { /* client disconnected */ }
  }

  private broadcast(): void {
    const data = JSON.stringify({ type: 'full', data: this.getStatus() });
    for (const ws of this.wsClients) {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      } catch { this.wsClients.delete(ws); }
    }
  }
}

// ---- Embedded HTML Dashboard ----
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Web3 Quant Trader Dashboard</title>
<style>
  :root {
    --bg: #0d1117; --bg2: #161b22; --bg3: #21262d; --border: #30363d;
    --text: #e6edf3; --text2: #8b949e; --green: #3fb950; --red: #f85149;
    --blue: #58a6ff; --yellow: #d29922; --purple: #bc8cff; --cyan: #39d2c0;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace; background: var(--bg); color: var(--text); font-size: 13px; }
  .header { background: var(--bg2); border-bottom: 1px solid var(--border); padding: 12px 20px; display: flex; align-items: center; justify-content: space-between; }
  .header h1 { font-size: 16px; color: var(--cyan); }
  .header .status { display: flex; align-items: center; gap: 12px; }
  .badge { padding: 3px 10px; border-radius: 12px; font-size: 11px; font-weight: 600; }
  .badge.live { background: rgba(248,81,73,.2); color: var(--red); border: 1px solid var(--red); }
  .badge.paper { background: rgba(210,153,34,.2); color: var(--yellow); border: 1px solid var(--yellow); }
  .badge.running { background: rgba(63,185,80,.2); color: var(--green); }
  .badge.stopped { background: rgba(248,81,73,.2); color: var(--red); }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .dot.green { background: var(--green); box-shadow: 0 0 6px var(--green); }
  .dot.red { background: var(--red); }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; padding: 16px; }
  .card { background: var(--bg2); border: 1px solid var(--border); border-radius: 8px; padding: 16px; }
  .card h3 { font-size: 11px; color: var(--text2); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px; }
  .card .value { font-size: 24px; font-weight: 700; }
  .card .sub { font-size: 12px; color: var(--text2); margin-top: 4px; }
  .positive { color: var(--green); }
  .negative { color: var(--red); }
  .neutral { color: var(--text2); }
  .main { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding: 0 16px 16px; }
  .full-width { grid-column: 1 / -1; }
  .table-wrap { overflow-x: auto; max-height: 400px; overflow-y: auto; }
  table { width: 100%; border-collapse: collapse; }
  th { font-size: 10px; color: var(--text2); text-transform: uppercase; letter-spacing: 1px; padding: 8px 12px; border-bottom: 1px solid var(--border); text-align: left; position: sticky; top: 0; background: var(--bg2); }
  td { padding: 8px 12px; border-bottom: 1px solid var(--border); font-size: 12px; }
  tr:hover { background: var(--bg3); }
  .signal-buy { color: var(--green); font-weight: 600; }
  .signal-sell { color: var(--red); font-weight: 600; }
  .signal-hold { color: var(--text2); }
  .strength-bar { width: 60px; height: 6px; background: var(--bg3); border-radius: 3px; overflow: hidden; display: inline-block; vertical-align: middle; margin-left: 6px; }
  .strength-fill { height: 100%; border-radius: 3px; }
  .prices-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
  .price-item { background: var(--bg3); border-radius: 6px; padding: 12px; display: flex; justify-content: space-between; align-items: center; }
  .price-item .pair { font-weight: 600; color: var(--blue); }
  .price-item .price { font-size: 16px; font-weight: 700; }
  canvas { width: 100% !important; height: 200px !important; }
  .chart-container { position: relative; height: 200px; }
  @media (max-width: 1200px) { .grid { grid-template-columns: repeat(2, 1fr); } .main { grid-template-columns: 1fr; } }
  @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
  .log-entry { padding: 4px 0; border-bottom: 1px solid rgba(48,54,61,0.5); font-size: 11px; }
  .log-time { color: var(--text2); margin-right: 8px; }
  .log-content { max-height: 300px; overflow-y: auto; }
</style>
</head>
<body>
<div class="header">
  <h1>⚡ Web3 Quant Trader</h1>
  <div class="status">
    <span id="uptime" class="badge" style="color:var(--text2)">--:--:--</span>
    <span id="modeBadge" class="badge paper">PAPER</span>
    <span id="statusBadge" class="badge running"><span class="dot green"></span> Running</span>
  </div>
</div>

<div class="grid">
  <div class="card">
    <h3>Total Value</h3>
    <div class="value" id="totalValue">$0.00</div>
    <div class="sub" id="totalPnl">--</div>
  </div>
  <div class="card">
    <h3>Daily P&L</h3>
    <div class="value" id="dailyPnl">$0.00</div>
    <div class="sub" id="dailyPnlPct">--</div>
  </div>
  <div class="card">
    <h3>Win Rate / Trades</h3>
    <div class="value" id="winRate">0%</div>
    <div class="sub" id="totalTrades">0 trades</div>
  </div>
  <div class="card">
    <h3>Max Drawdown</h3>
    <div class="value negative" id="maxDrawdown">0%</div>
    <div class="sub" id="sharpe">Sharpe: --</div>
  </div>
</div>

<div class="main">
  <div class="card">
    <h3>Live Prices & Signals</h3>
    <div class="prices-grid" id="pricesGrid"></div>
  </div>

  <div class="card">
    <h3>Open Positions</h3>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Pair</th><th>Side</th><th>Entry</th><th>Current</th><th>Amount</th><th>P&L</th><th>Strategy</th></tr></thead>
        <tbody id="positionsBody"></tbody>
      </table>
    </div>
  </div>

  <div class="card full-width">
    <h3>Recent Trades</h3>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Pair</th><th>Side</th><th>Price</th><th>Amount</th><th>Value</th><th>Strategy</th><th>Status</th></tr></thead>
        <tbody id="tradesBody"></tbody>
      </table>
    </div>
  </div>

  <div class="card full-width">
    <h3>Latest Signals</h3>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Pair</th><th>Strategy</th><th>Signal</th><th>Strength</th><th>Price</th><th>Reason</th></tr></thead>
        <tbody id="signalsBody"></tbody>
      </table>
    </div>
  </div>
</div>

<script>
const $ = id => document.getElementById(id);
let ws;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(proto + '//' + location.host);
  ws.onmessage = e => {
    try { const msg = JSON.parse(e.data); update(msg.data); } catch(e) {}
  };
  ws.onclose = () => setTimeout(connect, 3000);
  ws.onerror = () => ws.close();
}

function update(d) {
  if (!d) return;

  // Mode and status
  const mode = (d.mode || 'paper').toUpperCase();
  $('modeBadge').textContent = mode;
  $('modeBadge').className = 'badge ' + (mode === 'LIVE' ? 'live' : 'paper');
  $('statusBadge').innerHTML = d.running
    ? '<span class="dot green"></span> Running'
    : '<span class="dot red"></span> Stopped';
  $('statusBadge').className = 'badge ' + (d.running ? 'running' : 'stopped');

  // Uptime
  if (d.uptime) {
    const s = Math.floor(d.uptime / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    $('uptime').textContent = [h,m,sec].map(v => String(v).padStart(2,'0')).join(':');
  }

  // Snapshot
  const snap = d.snapshot;
  if (snap) {
    $('totalValue').textContent = '$' + fmt(snap.totalValueUSD);
    const tp = snap.totalPnl || 0;
    $('totalPnl').textContent = (tp >= 0 ? '+' : '') + '$' + fmt(tp) + ' (' + fmt(snap.totalPnlPercent) + '%)';
    $('totalPnl').className = 'sub ' + (tp >= 0 ? 'positive' : 'negative');
    $('dailyPnl').textContent = (snap.dailyPnl >= 0 ? '+$' : '-$') + fmt(Math.abs(snap.dailyPnl));
    $('dailyPnl').className = 'value ' + (snap.dailyPnl >= 0 ? 'positive' : 'negative');
    $('dailyPnlPct').textContent = fmt(snap.dailyPnlPercent) + '% today';
    $('winRate').textContent = fmt(snap.winRate) + '%';
    $('totalTrades').textContent = snap.totalTrades + ' trades';
    $('maxDrawdown').textContent = fmt(snap.maxDrawdown) + '%';
    $('sharpe').textContent = 'Sharpe: ' + fmt(snap.sharpeRatio);
  }

  // Prices & Signals
  if (d.prices) {
    let html = '';
    for (const [pair, price] of Object.entries(d.prices)) {
      const sig = d.signals && d.signals[pair];
      const sigClass = sig ? (sig.signal === 'BUY' ? 'signal-buy' : sig.signal === 'SELL' ? 'signal-sell' : 'signal-hold') : 'signal-hold';
      const sigText = sig ? sig.signal : 'WAIT';
      const strength = sig ? sig.strength : 0;
      html += '<div class="price-item"><div><div class="pair">' + pair + '</div><span class="' + sigClass + '">' + sigText + '</span>'
        + '<div class="strength-bar"><div class="strength-fill" style="width:' + (strength*100) + '%;background:' + (sigText==='BUY'?'var(--green)':sigText==='SELL'?'var(--red)':'var(--text2)') + '"></div></div>'
        + '</div><div class="price">$' + Number(price).toFixed(2) + '</div></div>';
    }
    $('pricesGrid').innerHTML = html || '<div style="color:var(--text2)">Waiting for price data...</div>';
  }

  // Positions
  if (d.positions) {
    let html = '';
    for (const p of d.positions) {
      const pnlClass = p.unrealizedPnl >= 0 ? 'positive' : 'negative';
      html += '<tr><td style="color:var(--blue)">' + p.pair + '</td><td class="positive">' + p.side + '</td>'
        + '<td>$' + fmt(p.entryPrice) + '</td><td>$' + fmt(p.currentPrice) + '</td>'
        + '<td>' + Number(p.amount).toFixed(4) + '</td>'
        + '<td class="' + pnlClass + '">' + (p.unrealizedPnl>=0?'+':'') + '$' + fmt(p.unrealizedPnl) + ' (' + fmt(p.unrealizedPnlPercent) + '%)</td>'
        + '<td>' + p.strategy + '</td></tr>';
    }
    $('positionsBody').innerHTML = html || '<tr><td colspan="7" style="color:var(--text2);text-align:center">No open positions</td></tr>';
  }

  // Recent Trades
  if (d.recentTrades) {
    let html = '';
    for (const t of d.recentTrades.slice(0, 30)) {
      const sideClass = t.side === 'BUY' ? 'signal-buy' : 'signal-sell';
      const statusColor = t.status === 'confirmed' ? 'var(--green)' : t.status === 'failed' ? 'var(--red)' : 'var(--yellow)';
      html += '<tr><td>' + timeAgo(t.timestamp) + '</td><td style="color:var(--blue)">' + t.pair + '</td>'
        + '<td class="' + sideClass + '">' + t.side + '</td>'
        + '<td>$' + fmt(t.price) + '</td><td>' + Number(t.amount).toFixed(4) + '</td>'
        + '<td>$' + fmt(t.valueUSD) + '</td><td>' + t.strategy + '</td>'
        + '<td style="color:' + statusColor + '">' + t.status + '</td></tr>';
    }
    $('tradesBody').innerHTML = html || '<tr><td colspan="8" style="color:var(--text2);text-align:center">No trades yet</td></tr>';
  }

  // Signals (fetch separately)
  fetchSignals();
}

async function fetchSignals() {
  try {
    const resp = await fetch('/api/signals');
    const signals = await resp.json();
    let html = '';
    for (const s of signals.slice(0, 30)) {
      const sigClass = s.signal === 'BUY' ? 'signal-buy' : s.signal === 'SELL' ? 'signal-sell' : 'signal-hold';
      html += '<tr><td>' + timeAgo(s.timestamp) + '</td><td style="color:var(--blue)">' + s.pair + '</td>'
        + '<td>' + s.strategy + '</td><td class="' + sigClass + '">' + s.signal + '</td>'
        + '<td>' + (s.strength * 100).toFixed(0) + '%</td>'
        + '<td>$' + Number(s.price).toFixed(2) + '</td>'
        + '<td style="max-width:400px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + s.reason + '</td></tr>';
    }
    $('signalsBody').innerHTML = html || '<tr><td colspan="7" style="color:var(--text2);text-align:center">No signals yet</td></tr>';
  } catch {}
}

function fmt(n) { return Number(n || 0).toFixed(2); }
function timeAgo(ts) {
  const diff = Date.now() - ts;
  if (diff < 60000) return Math.floor(diff/1000) + 's ago';
  if (diff < 3600000) return Math.floor(diff/60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff/3600000) + 'h ago';
  return new Date(ts).toLocaleDateString();
}

connect();
</script>
</body>
</html>`;
