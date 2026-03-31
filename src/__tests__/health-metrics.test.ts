import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MetricsCollector } from '../web/metrics-collector';
import { createHealthRouter } from '../web/health';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

/**
 * Helper: exercise an Express Router by finding its route handler and invoking it
 * with mocked req/res objects.
 */
function callRoute(
  router: any,
  method: string,
  path: string,
): { status: number; body: any; headers: Record<string, string>; text: string } {
  const result = { status: 200, body: null as any, headers: {} as Record<string, string>, text: '' };

  // Walk the router stack to find the matching handler
  const layer = router.stack.find(
    (l: any) => l.route && l.route.path === path && l.route.methods[method],
  );

  if (!layer) {
    throw new Error(`No route found for ${method.toUpperCase()} ${path}`);
  }

  const handler = layer.route.stack[0].handle;

  const req = {};
  const res = {
    status(code: number) {
      result.status = code;
      return res;
    },
    json(data: any) {
      result.body = data;
      result.text = JSON.stringify(data);
      return res;
    },
    setHeader(key: string, value: string) {
      result.headers[key.toLowerCase()] = value;
      return res;
    },
    send(data: string) {
      result.text = data;
      return res;
    },
  };

  handler(req, res);
  return result;
}

// ---- MetricsCollector Tests ----

describe('MetricsCollector', () => {
  let mc: MetricsCollector;

  beforeEach(() => {
    mc = new MetricsCollector();
  });

  describe('recordTrade', () => {
    it('increments trade counter', () => {
      mc.recordTrade('BUY', 'WETH/USDC', 'filled');
      mc.recordTrade('BUY', 'WETH/USDC', 'filled');
      mc.recordTrade('SELL', 'WETH/USDC', 'filled');

      const output = mc.toPrometheus();
      expect(output).toContain('trades_total{side="BUY",pair="WETH/USDC",status="filled"} 2');
      expect(output).toContain('trades_total{side="SELL",pair="WETH/USDC",status="filled"} 1');
    });

    it('tracks different pairs separately', () => {
      mc.recordTrade('BUY', 'WETH/USDC', 'filled');
      mc.recordTrade('BUY', 'WBTC/USDC', 'filled');

      const output = mc.toPrometheus();
      expect(output).toContain('pair="WETH/USDC"');
      expect(output).toContain('pair="WBTC/USDC"');
    });

    it('tracks failed trades', () => {
      mc.recordTrade('BUY', 'WETH/USDC', 'failed');

      const output = mc.toPrometheus();
      expect(output).toContain('status="failed"');
    });
  });

  describe('updatePortfolioValue', () => {
    it('sets portfolio value gauge', () => {
      mc.updatePortfolioValue(15234.50);
      const output = mc.toPrometheus();
      expect(output).toContain('portfolio_value_usd 15234.5');
    });
  });

  describe('updateDrawdown', () => {
    it('sets drawdown gauge', () => {
      mc.updateDrawdown(3.2);
      const output = mc.toPrometheus();
      expect(output).toContain('drawdown_percent 3.2');
    });
  });

  describe('updateOpenPositions', () => {
    it('sets open positions gauge', () => {
      mc.updateOpenPositions(5);
      const output = mc.toPrometheus();
      expect(output).toContain('open_positions 5');
    });
  });

  describe('recordOrderLatency', () => {
    it('records latencies into histogram buckets', () => {
      mc.recordOrderLatency(0.05); // <= 0.1
      mc.recordOrderLatency(0.3);  // <= 0.5
      mc.recordOrderLatency(0.8);  // <= 1
      mc.recordOrderLatency(3);    // <= 5
      mc.recordOrderLatency(15);   // <= 30

      const output = mc.toPrometheus();
      expect(output).toContain('order_latency_seconds_bucket{le="0.1"} 1');
      expect(output).toContain('order_latency_seconds_bucket{le="0.5"} 2');
      expect(output).toContain('order_latency_seconds_bucket{le="1"} 3');
      expect(output).toContain('order_latency_seconds_bucket{le="2"} 3');
      expect(output).toContain('order_latency_seconds_bucket{le="5"} 4');
      expect(output).toContain('order_latency_seconds_bucket{le="10"} 4');
      expect(output).toContain('order_latency_seconds_bucket{le="30"} 5');
      expect(output).toContain('order_latency_seconds_bucket{le="+Inf"} 5');
      expect(output).toContain('order_latency_seconds_count 5');
    });

    it('accumulates sum correctly', () => {
      mc.recordOrderLatency(1.5);
      mc.recordOrderLatency(2.5);
      const output = mc.toPrometheus();
      expect(output).toContain('order_latency_seconds_sum 4');
      expect(output).toContain('order_latency_seconds_count 2');
    });
  });

  describe('toPrometheus', () => {
    it('produces valid Prometheus text format', () => {
      mc.recordTrade('BUY', 'WETH/USDC', 'filled');
      mc.updatePortfolioValue(10000);
      mc.updateDrawdown(5);
      mc.recordOrderLatency(0.2);

      const output = mc.toPrometheus();

      // Check HELP and TYPE lines
      expect(output).toContain('# HELP trades_total Total number of trades');
      expect(output).toContain('# TYPE trades_total counter');
      expect(output).toContain('# HELP portfolio_value_usd Current portfolio value in USD');
      expect(output).toContain('# TYPE portfolio_value_usd gauge');
      expect(output).toContain('# HELP drawdown_percent Current drawdown percentage');
      expect(output).toContain('# TYPE drawdown_percent gauge');
      expect(output).toContain('# HELP open_positions Number of open positions');
      expect(output).toContain('# TYPE open_positions gauge');
      expect(output).toContain('# HELP order_latency_seconds Order execution latency');
      expect(output).toContain('# TYPE order_latency_seconds histogram');
    });

    it('outputs default zero value when no trades recorded', () => {
      const output = mc.toPrometheus();
      expect(output).toContain('trades_total 0');
      expect(output).toContain('portfolio_value_usd 0');
      expect(output).toContain('drawdown_percent 0');
    });

    it('ends with a newline', () => {
      const output = mc.toPrometheus();
      expect(output.endsWith('\n')).toBe(true);
    });
  });

  describe('reset', () => {
    it('resets all metrics', () => {
      mc.recordTrade('BUY', 'WETH/USDC', 'filled');
      mc.updatePortfolioValue(10000);
      mc.updateDrawdown(5);
      mc.recordOrderLatency(1);
      mc.reset();

      const output = mc.toPrometheus();
      expect(output).toContain('trades_total 0');
      expect(output).toContain('portfolio_value_usd 0');
      expect(output).toContain('drawdown_percent 0');
      expect(output).toContain('order_latency_seconds_count 0');
      expect(output).toContain('order_latency_seconds_sum 0');
    });
  });

  describe('EventBus integration', () => {
    it('records trades from TRADE_EXECUTED events', async () => {
      const bus = new EventBus();
      mc.subscribe(bus);

      await bus.emit(Events.TRADE_EXECUTED, {
        id: '1',
        pair: 'WETH/USDC',
        side: 'BUY',
        price: 2000,
        amount: 1,
        valueUSD: 2000,
        strategy: 'test',
      });

      const output = mc.toPrometheus();
      expect(output).toContain('trades_total{side="BUY",pair="WETH/USDC",status="filled"} 1');

      mc.unsubscribe();
    });

    it('records failed trades from TRADE_FAILED events', async () => {
      const bus = new EventBus();
      mc.subscribe(bus);

      await bus.emit(Events.TRADE_FAILED, {
        id: '2',
        pair: 'WBTC/USDC',
        side: 'SELL',
        price: 50000,
        amount: 0.1,
        valueUSD: 5000,
        strategy: 'test',
      });

      const output = mc.toPrometheus();
      expect(output).toContain('trades_total{side="SELL",pair="WBTC/USDC",status="failed"} 1');

      mc.unsubscribe();
    });

    it('increments open_positions on POSITION_OPENED', async () => {
      const bus = new EventBus();
      mc.subscribe(bus);

      await bus.emit(Events.POSITION_OPENED, {
        id: 'p1',
        pair: 'WETH/USDC',
        side: 'LONG',
        entryPrice: 2000,
        currentPrice: 2000,
        amount: 1,
        pnlPercent: 0,
      });

      const output = mc.toPrometheus();
      expect(output).toContain('open_positions 1');

      mc.unsubscribe();
    });

    it('decrements open_positions on POSITION_CLOSED', async () => {
      const bus = new EventBus();
      mc.subscribe(bus);

      mc.updateOpenPositions(3);

      await bus.emit(Events.POSITION_CLOSED, {
        id: 'p1',
        pair: 'WETH/USDC',
        side: 'LONG',
        entryPrice: 2000,
        currentPrice: 2100,
        amount: 1,
        pnlPercent: 5,
      });

      const output = mc.toPrometheus();
      expect(output).toContain('open_positions 2');

      mc.unsubscribe();
    });

    it('does not go below 0 for open_positions', async () => {
      const bus = new EventBus();
      mc.subscribe(bus);

      await bus.emit(Events.POSITION_CLOSED, {
        id: 'p1',
        pair: 'WETH/USDC',
        side: 'LONG',
        entryPrice: 2000,
        currentPrice: 2100,
        amount: 1,
        pnlPercent: 5,
      });

      const output = mc.toPrometheus();
      expect(output).toContain('open_positions 0');

      mc.unsubscribe();
    });

    it('unsubscribe stops collecting events', async () => {
      const bus = new EventBus();
      mc.subscribe(bus);
      mc.unsubscribe();

      await bus.emit(Events.TRADE_EXECUTED, {
        id: '3',
        pair: 'WETH/USDC',
        side: 'BUY',
        price: 2000,
        amount: 1,
        valueUSD: 2000,
        strategy: 'test',
      });

      const output = mc.toPrometheus();
      expect(output).toContain('trades_total 0');
    });
  });
});

// ---- Health Router Tests ----

describe('Health Router', () => {
  let mc: MetricsCollector;

  beforeEach(() => {
    mc = new MetricsCollector();
  });

  describe('GET /health', () => {
    it('returns ok when all checks pass', () => {
      const router = createHealthRouter(mc, {
        checkDatabase: () => true,
        checkPriceFeed: () => true,
        checkExchange: () => true,
      });

      const result = callRoute(router, 'get', '/health');
      expect(result.status).toBe(200);
      expect(result.body.status).toBe('ok');
      expect(result.body.uptime).toBeTypeOf('number');
      expect(result.body.checks.database).toBe(true);
      expect(result.body.checks.priceFeed).toBe(true);
      expect(result.body.checks.exchange).toBe(true);
    });

    it('returns degraded when some checks fail', () => {
      const router = createHealthRouter(mc, {
        checkDatabase: () => true,
        checkPriceFeed: () => false,
        checkExchange: () => true,
      });

      const result = callRoute(router, 'get', '/health');
      expect(result.status).toBe(200);
      expect(result.body.status).toBe('degraded');
      expect(result.body.checks.priceFeed).toBe(false);
    });

    it('returns error with 503 when all checks fail', () => {
      const router = createHealthRouter(mc, {
        checkDatabase: () => false,
        checkPriceFeed: () => false,
        checkExchange: () => false,
      });

      const result = callRoute(router, 'get', '/health');
      expect(result.status).toBe(503);
      expect(result.body.status).toBe('error');
    });

    it('defaults to true when no check functions provided', () => {
      const router = createHealthRouter(mc);

      const result = callRoute(router, 'get', '/health');
      expect(result.status).toBe(200);
      expect(result.body.status).toBe('ok');
      expect(result.body.checks.database).toBe(true);
      expect(result.body.checks.priceFeed).toBe(true);
      expect(result.body.checks.exchange).toBe(true);
    });

    it('includes uptime in seconds', () => {
      const router = createHealthRouter(mc);

      const result = callRoute(router, 'get', '/health');
      expect(result.body.uptime).toBeGreaterThanOrEqual(0);
    });
  });

  describe('GET /metrics', () => {
    it('returns Prometheus text format', () => {
      mc.recordTrade('BUY', 'WETH/USDC', 'filled');
      mc.updatePortfolioValue(15234.50);
      mc.updateDrawdown(3.2);
      mc.recordOrderLatency(0.2);

      const router = createHealthRouter(mc);

      const result = callRoute(router, 'get', '/metrics');
      expect(result.headers['content-type']).toContain('text/plain');
      expect(result.text).toContain('# HELP trades_total');
      expect(result.text).toContain('# TYPE trades_total counter');
      expect(result.text).toContain('trades_total{side="BUY",pair="WETH/USDC",status="filled"} 1');
      expect(result.text).toContain('portfolio_value_usd 15234.5');
      expect(result.text).toContain('drawdown_percent 3.2');
      expect(result.text).toContain('order_latency_seconds_bucket');
    });

    it('returns empty metrics when nothing recorded', () => {
      const router = createHealthRouter(mc);

      const result = callRoute(router, 'get', '/metrics');
      expect(result.text).toContain('trades_total 0');
      expect(result.text).toContain('portfolio_value_usd 0');
    });
  });
});
