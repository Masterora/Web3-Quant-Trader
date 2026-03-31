import { Router } from 'express';
import type { AuthManager } from './auth';
import type { ApiKeyManager } from './api-keys';
import type { AccountManager } from '../accounts/account-manager';
import type { VaRCalculator } from '../risk/var-calculator';
import type { PortfolioAnalyticsCalculator } from '../risk/portfolio-analytics';
import type { FundingMonitor } from '../risk/funding-monitor';
import type { ReportGenerator } from '../reports/report-generator';
import type { FactorRegistry } from '../alpha/factor-registry';
import type { SignalAggregator } from '../alpha/signal-aggregator';

export interface ApiRouteDeps {
  authManager?: AuthManager;
  apiKeyManager?: ApiKeyManager;
  accountManager?: AccountManager;
  varCalculator?: VaRCalculator;
  portfolioAnalytics?: PortfolioAnalyticsCalculator;
  fundingMonitor?: FundingMonitor;
  reportGenerator?: ReportGenerator;
  factorRegistry?: FactorRegistry;
  signalAggregator?: SignalAggregator;
}

export function createApiRoutes(deps: ApiRouteDeps): Router {
  const router = Router();

  // ===================== Auth endpoints =====================

  router.post('/api/auth/login', (req, res) => {
    if (!deps.authManager) return res.status(501).json({ error: 'Auth not configured' });
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
    const result = deps.authManager.login(username, password);
    if (!result) return res.status(401).json({ error: 'Invalid credentials' });
    res.json(result);
  });

  router.post('/api/auth/refresh', (req, res) => {
    if (!deps.authManager) return res.status(501).json({ error: 'Auth not configured' });
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(400).json({ error: 'Refresh token required' });
    const result = deps.authManager.refresh(refreshToken);
    if (!result) return res.status(401).json({ error: 'Invalid refresh token' });
    res.json(result);
  });

  // ===================== Account endpoints =====================

  router.get('/api/accounts', (req, res) => {
    if (!deps.accountManager) return res.status(501).json({ error: 'Not configured' });
    res.json(deps.accountManager.getAllAccounts());
  });

  // ===================== Risk endpoints =====================

  router.get('/api/risk/var', (req, res) => {
    if (!deps.varCalculator) return res.status(501).json({ error: 'Not configured' });
    // Return default VaR result (no positions)
    res.json({ var95: 0, var99: 0, cvar95: 0, message: 'No positions' });
  });

  router.get('/api/risk/analytics', (req, res) => {
    if (!deps.portfolioAnalytics) return res.status(501).json({ error: 'Not configured' });
    res.json({ sharpe: 0, sortino: 0, calmar: 0, message: 'No data' });
  });

  router.get('/api/risk/funding', (req, res) => {
    if (!deps.fundingMonitor) return res.status(501).json({ error: 'Not configured' });
    const rates = deps.fundingMonitor.getAllLatestRates();
    res.json({ rates, message: rates.length === 0 ? 'No funding data' : undefined });
  });

  // ===================== Report endpoints =====================

  router.get('/api/reports/:type', (req, res) => {
    if (!deps.reportGenerator) return res.status(501).json({ error: 'Not configured' });
    const type = req.params.type;
    if (!['daily', 'weekly', 'monthly'].includes(type)) {
      return res.status(400).json({ error: 'Invalid report type' });
    }
    res.json({ type, data: null, message: 'No report data' });
  });

  // ===================== Alpha endpoints =====================

  router.get('/api/alpha/factors', (req, res) => {
    if (!deps.factorRegistry) return res.status(501).json({ error: 'Not configured' });
    const factors = deps.factorRegistry.getAll();
    res.json(factors.map((f: any) => ({ name: f.name, category: f.category })));
  });

  // ===================== API Key CRUD =====================

  router.get('/api/api-keys', (req, res) => {
    if (!deps.apiKeyManager) return res.status(501).json({ error: 'Not configured' });
    res.json(deps.apiKeyManager.getAllKeys());
  });

  router.post('/api/api-keys', (req, res) => {
    if (!deps.apiKeyManager) return res.status(501).json({ error: 'Not configured' });
    const { name, permissions, ipWhitelist } = req.body;
    const key = deps.apiKeyManager.createKey(name || 'unnamed', permissions, ipWhitelist);
    res.status(201).json(key);
  });

  router.delete('/api/api-keys/:id', (req, res) => {
    if (!deps.apiKeyManager) return res.status(501).json({ error: 'Not configured' });
    const deleted = deps.apiKeyManager.deleteKey(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Not found' });
    res.json({ deleted: true });
  });

  return router;
}
