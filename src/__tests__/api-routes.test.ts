import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApiRoutes } from '../web/api-routes';
import type { ApiRouteDeps } from '../web/api-routes';
import type { AuthManager } from '../web/auth';
import type { ApiKeyManager } from '../web/api-keys';
import type { AccountManager } from '../accounts/account-manager';
import type { VaRCalculator } from '../risk/var-calculator';
import type { PortfolioAnalyticsCalculator } from '../risk/portfolio-analytics';
import type { FundingMonitor } from '../risk/funding-monitor';
import type { ReportGenerator } from '../reports/report-generator';
import type { FactorRegistry } from '../alpha/factor-registry';

// Helpers to create mock req/res
const mockReq = (overrides: any = {}) => ({
  headers: {},
  query: {},
  cookies: {},
  params: {},
  body: {},
  path: '/',
  ip: '127.0.0.1',
  ...overrides,
});

const mockRes = () => {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

// Helper to invoke a route handler from the router
function findHandler(router: any, method: string, path: string): any {
  for (const layer of router.stack) {
    if (layer.route) {
      const routePath = layer.route.path;
      const routeMethod = Object.keys(layer.route.methods)[0];
      if (routeMethod === method.toLowerCase() && matchPath(routePath, path)) {
        return {
          handler: layer.route.stack[0].handle,
          params: extractParams(routePath, path),
        };
      }
    }
  }
  return null;
}

function matchPath(routePath: string, requestPath: string): boolean {
  // Convert route path like /api/reports/:type to regex
  const paramPattern = routePath.replace(/:[^/]+/g, '([^/]+)');
  const regex = new RegExp(`^${paramPattern}$`);
  return regex.test(requestPath);
}

function extractParams(routePath: string, requestPath: string): Record<string, string> {
  const paramNames: string[] = [];
  const paramPattern = routePath.replace(/:([^/]+)/g, (_match, name) => {
    paramNames.push(name);
    return '([^/]+)';
  });
  const regex = new RegExp(`^${paramPattern}$`);
  const match = requestPath.match(regex);
  const params: Record<string, string> = {};
  if (match) {
    paramNames.forEach((name, index) => {
      params[name] = match[index + 1];
    });
  }
  return params;
}

async function callRoute(router: any, method: string, path: string, reqOverrides: any = {}) {
  const found = findHandler(router, method, path);
  if (!found) throw new Error(`Route not found: ${method} ${path}`);

  const req = mockReq({ path, params: found.params, ...reqOverrides });
  const res = mockRes();

  await found.handler(req, res);
  return { req, res };
}

describe('API Routes', () => {
  // ===================== Auth endpoints =====================

  describe('POST /api/auth/login', () => {
    it('should return tokens for valid credentials', async () => {
      const loginResult = {
        accessToken: 'access-123',
        refreshToken: 'refresh-123',
        user: { id: 'u1', username: 'admin', role: 'admin' },
      };
      const authManager = {
        login: vi.fn().mockReturnValue(loginResult),
      } as any;

      const router = createApiRoutes({ authManager });
      const { res } = await callRoute(router, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'pass123' },
      });

      expect(authManager.login).toHaveBeenCalledWith('admin', 'pass123');
      expect(res.json).toHaveBeenCalledWith(loginResult);
    });

    it('should return 401 for invalid credentials', async () => {
      const authManager = {
        login: vi.fn().mockReturnValue(null),
      } as any;

      const router = createApiRoutes({ authManager });
      const { res } = await callRoute(router, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'wrong' },
      });

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid credentials' });
    });

    it('should return 501 when no auth manager configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'POST', '/api/auth/login', {
        body: { username: 'admin', password: 'pass' },
      });

      expect(res.status).toHaveBeenCalledWith(501);
      expect(res.json).toHaveBeenCalledWith({ error: 'Auth not configured' });
    });

    it('should return 400 when username or password missing', async () => {
      const authManager = { login: vi.fn() } as any;
      const router = createApiRoutes({ authManager });

      const { res } = await callRoute(router, 'POST', '/api/auth/login', {
        body: { username: 'admin' },
      });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Username and password required' });
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('should return new access token for valid refresh token', async () => {
      const refreshResult = { accessToken: 'new-access-456' };
      const authManager = {
        refresh: vi.fn().mockReturnValue(refreshResult),
      } as any;

      const router = createApiRoutes({ authManager });
      const { res } = await callRoute(router, 'POST', '/api/auth/refresh', {
        body: { refreshToken: 'valid-refresh' },
      });

      expect(authManager.refresh).toHaveBeenCalledWith('valid-refresh');
      expect(res.json).toHaveBeenCalledWith(refreshResult);
    });

    it('should return 401 for invalid refresh token', async () => {
      const authManager = {
        refresh: vi.fn().mockReturnValue(null),
      } as any;

      const router = createApiRoutes({ authManager });
      const { res } = await callRoute(router, 'POST', '/api/auth/refresh', {
        body: { refreshToken: 'invalid-refresh' },
      });

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid refresh token' });
    });

    it('should return 501 when no auth manager configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'POST', '/api/auth/refresh', {
        body: { refreshToken: 'token' },
      });

      expect(res.status).toHaveBeenCalledWith(501);
    });

    it('should return 400 when refresh token is missing', async () => {
      const authManager = { refresh: vi.fn() } as any;
      const router = createApiRoutes({ authManager });

      const { res } = await callRoute(router, 'POST', '/api/auth/refresh', {
        body: {},
      });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Refresh token required' });
    });
  });

  // ===================== Account endpoints =====================

  describe('GET /api/accounts', () => {
    it('should return list of accounts', async () => {
      const accounts = [
        { id: 'acc-1', name: 'Main', enabled: true },
        { id: 'acc-2', name: 'Backup', enabled: false },
      ];
      const accountManager = {
        getAllAccounts: vi.fn().mockReturnValue(accounts),
      } as any;

      const router = createApiRoutes({ accountManager });
      const { res } = await callRoute(router, 'GET', '/api/accounts');

      expect(accountManager.getAllAccounts).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(accounts);
    });

    it('should return 501 when no account manager configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/accounts');

      expect(res.status).toHaveBeenCalledWith(501);
      expect(res.json).toHaveBeenCalledWith({ error: 'Not configured' });
    });
  });

  // ===================== Risk endpoints =====================

  describe('GET /api/risk/var', () => {
    it('should return VaR data when calculator is configured', async () => {
      const varCalculator = {} as any;
      const router = createApiRoutes({ varCalculator });
      const { res } = await callRoute(router, 'GET', '/api/risk/var');

      expect(res.json).toHaveBeenCalledWith({
        var95: 0, var99: 0, cvar95: 0, message: 'No positions',
      });
    });

    it('should return 501 when no VaR calculator configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/risk/var');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  describe('GET /api/risk/analytics', () => {
    it('should return analytics data when configured', async () => {
      const portfolioAnalytics = {} as any;
      const router = createApiRoutes({ portfolioAnalytics });
      const { res } = await callRoute(router, 'GET', '/api/risk/analytics');

      expect(res.json).toHaveBeenCalledWith({
        sharpe: 0, sortino: 0, calmar: 0, message: 'No data',
      });
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/risk/analytics');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  describe('GET /api/risk/funding', () => {
    it('should return funding rates when monitor has data', async () => {
      const rates = [
        { exchange: 'binance', pair: 'BTC/USDT', rate: 0.0001, timestamp: Date.now() },
      ];
      const fundingMonitor = {
        getAllLatestRates: vi.fn().mockReturnValue(rates),
      } as any;

      const router = createApiRoutes({ fundingMonitor });
      const { res } = await callRoute(router, 'GET', '/api/risk/funding');

      expect(res.json).toHaveBeenCalledWith({ rates, message: undefined });
    });

    it('should return empty funding data when no rates', async () => {
      const fundingMonitor = {
        getAllLatestRates: vi.fn().mockReturnValue([]),
      } as any;

      const router = createApiRoutes({ fundingMonitor });
      const { res } = await callRoute(router, 'GET', '/api/risk/funding');

      expect(res.json).toHaveBeenCalledWith({ rates: [], message: 'No funding data' });
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/risk/funding');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  // ===================== Report endpoints =====================

  describe('GET /api/reports/:type', () => {
    it('should return daily report data', async () => {
      const reportGenerator = {} as any;
      const router = createApiRoutes({ reportGenerator });
      const { res } = await callRoute(router, 'GET', '/api/reports/daily');

      expect(res.json).toHaveBeenCalledWith({ type: 'daily', data: null, message: 'No report data' });
    });

    it('should return weekly report data', async () => {
      const reportGenerator = {} as any;
      const router = createApiRoutes({ reportGenerator });
      const { res } = await callRoute(router, 'GET', '/api/reports/weekly');

      expect(res.json).toHaveBeenCalledWith({ type: 'weekly', data: null, message: 'No report data' });
    });

    it('should return monthly report data', async () => {
      const reportGenerator = {} as any;
      const router = createApiRoutes({ reportGenerator });
      const { res } = await callRoute(router, 'GET', '/api/reports/monthly');

      expect(res.json).toHaveBeenCalledWith({ type: 'monthly', data: null, message: 'No report data' });
    });

    it('should return 400 for invalid report type', async () => {
      const reportGenerator = {} as any;
      const router = createApiRoutes({ reportGenerator });
      const { res } = await callRoute(router, 'GET', '/api/reports/invalid');

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid report type' });
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/reports/daily');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  // ===================== Alpha endpoints =====================

  describe('GET /api/alpha/factors', () => {
    it('should return factor list', async () => {
      const factors = [
        { name: 'momentum', category: 'MOMENTUM' },
        { name: 'mean-reversion', category: 'MEAN_REVERSION' },
      ];
      const factorRegistry = {
        getAll: vi.fn().mockReturnValue(factors),
      } as any;

      const router = createApiRoutes({ factorRegistry });
      const { res } = await callRoute(router, 'GET', '/api/alpha/factors');

      expect(factorRegistry.getAll).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith([
        { name: 'momentum', category: 'MOMENTUM' },
        { name: 'mean-reversion', category: 'MEAN_REVERSION' },
      ]);
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/alpha/factors');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  // ===================== API Key CRUD =====================

  describe('GET /api/api-keys', () => {
    it('should return all keys (without raw key)', async () => {
      const keys = [
        { id: 'k1', name: 'key-1', keyHash: 'hash1', permissions: ['read'], enabled: true },
        { id: 'k2', name: 'key-2', keyHash: 'hash2', permissions: ['admin'], enabled: true },
      ];
      const apiKeyManager = {
        getAllKeys: vi.fn().mockReturnValue(keys),
      } as any;

      const router = createApiRoutes({ apiKeyManager });
      const { res } = await callRoute(router, 'GET', '/api/api-keys');

      expect(apiKeyManager.getAllKeys).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(keys);
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'GET', '/api/api-keys');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  describe('POST /api/api-keys', () => {
    it('should create a new API key', async () => {
      const createdKey = {
        id: 'k-new', name: 'my-key', key: 'wqt_abc123', keyHash: 'hash',
        permissions: ['read', 'trade'], ipWhitelist: ['10.0.0.1'],
        createdAt: Date.now(), lastUsedAt: 0, enabled: true,
      };
      const apiKeyManager = {
        createKey: vi.fn().mockReturnValue(createdKey),
      } as any;

      const router = createApiRoutes({ apiKeyManager });
      const { res } = await callRoute(router, 'POST', '/api/api-keys', {
        body: { name: 'my-key', permissions: ['read', 'trade'], ipWhitelist: ['10.0.0.1'] },
      });

      expect(apiKeyManager.createKey).toHaveBeenCalledWith('my-key', ['read', 'trade'], ['10.0.0.1']);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(createdKey);
    });

    it('should use "unnamed" as default name', async () => {
      const apiKeyManager = {
        createKey: vi.fn().mockReturnValue({ id: 'k1' }),
      } as any;

      const router = createApiRoutes({ apiKeyManager });
      await callRoute(router, 'POST', '/api/api-keys', {
        body: {},
      });

      expect(apiKeyManager.createKey).toHaveBeenCalledWith('unnamed', undefined, undefined);
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'POST', '/api/api-keys', {
        body: { name: 'test' },
      });

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });

  describe('DELETE /api/api-keys/:id', () => {
    it('should delete an existing key', async () => {
      const apiKeyManager = {
        deleteKey: vi.fn().mockReturnValue(true),
      } as any;

      const router = createApiRoutes({ apiKeyManager });
      const { res } = await callRoute(router, 'DELETE', '/api/api-keys/key-123');

      expect(apiKeyManager.deleteKey).toHaveBeenCalledWith('key-123');
      expect(res.json).toHaveBeenCalledWith({ deleted: true });
    });

    it('should return 404 for non-existent key', async () => {
      const apiKeyManager = {
        deleteKey: vi.fn().mockReturnValue(false),
      } as any;

      const router = createApiRoutes({ apiKeyManager });
      const { res } = await callRoute(router, 'DELETE', '/api/api-keys/nonexistent');

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Not found' });
    });

    it('should return 501 when not configured', async () => {
      const router = createApiRoutes({});
      const { res } = await callRoute(router, 'DELETE', '/api/api-keys/key-1');

      expect(res.status).toHaveBeenCalledWith(501);
    });
  });
});
