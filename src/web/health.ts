import { Router, Request, Response } from 'express';
import { MetricsCollector } from './metrics-collector';

export interface HealthCheckDependencies {
  /** Returns true if the database connection is healthy. */
  checkDatabase?: () => boolean;
  /** Returns true if the price feed is healthy. */
  checkPriceFeed?: () => boolean;
  /** Returns true if the exchange connection is healthy. */
  checkExchange?: () => boolean;
}

const startTime = Date.now();

/**
 * Create an Express Router providing /health and /metrics endpoints.
 */
export function createHealthRouter(
  metricsCollector: MetricsCollector,
  deps: HealthCheckDependencies = {},
): Router {
  const router = Router();

  /**
   * GET /health
   * Returns system health status with dependency checks.
   */
  router.get('/health', (_req: Request, res: Response) => {
    const checks: Record<string, boolean> = {
      database: deps.checkDatabase ? deps.checkDatabase() : true,
      priceFeed: deps.checkPriceFeed ? deps.checkPriceFeed() : true,
      exchange: deps.checkExchange ? deps.checkExchange() : true,
    };

    const allHealthy = Object.values(checks).every(v => v === true);
    const someHealthy = Object.values(checks).some(v => v === true);

    let status: 'ok' | 'degraded' | 'error';
    if (allHealthy) {
      status = 'ok';
    } else if (someHealthy) {
      status = 'degraded';
    } else {
      status = 'error';
    }

    const uptime = Math.floor((Date.now() - startTime) / 1000);

    const httpStatus = status === 'error' ? 503 : 200;
    res.status(httpStatus).json({
      status,
      uptime,
      checks,
    });
  });

  /**
   * GET /metrics
   * Returns Prometheus text exposition format metrics.
   */
  router.get('/metrics', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(metricsCollector.toPrometheus());
  });

  return router;
}
