import type { Request, Response, NextFunction } from 'express';
import type { AuthManager, TokenPayload } from './auth';
import type { ApiKeyManager, ApiKey } from './api-keys';

export interface AuthMiddlewareConfig {
  authManager?: AuthManager;
  apiKeyManager?: ApiKeyManager;
  dashboardPassword?: string;   // legacy DASHBOARD_PASSWORD
  publicPaths?: string[];       // paths that don't require auth (default: ['/health', '/metrics'])
}

export function createAuthMiddleware(config: AuthMiddlewareConfig) {
  const publicPaths = config.publicPaths ?? ['/health', '/metrics'];

  return (req: Request, res: Response, next: NextFunction) => {
    // Public paths don't need auth
    if (publicPaths.some(p => req.path.startsWith(p))) {
      return next();
    }

    // Check Bearer token (JWT)
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ') && config.authManager) {
      const token = authHeader.slice(7);
      const payload = config.authManager.verifyToken(token);
      if (payload) {
        (req as any).user = payload;
        return next();
      }
    }

    // Check x-api-key header
    const apiKey = req.headers['x-api-key'] as string;
    if (apiKey && config.apiKeyManager) {
      const key = config.apiKeyManager.validateKey(apiKey, undefined, req.ip);
      if (key) {
        (req as any).apiKey = key;
        return next();
      }
    }

    // Check legacy dashboard password (query param or cookie)
    if (config.dashboardPassword) {
      const pwd = (req.query.password as string) || req.cookies?.password;
      if (pwd === config.dashboardPassword) {
        return next();
      }
    }

    // No auth configured = open access
    if (!config.authManager && !config.apiKeyManager && !config.dashboardPassword) {
      return next();
    }

    res.status(401).json({ error: 'Unauthorized' });
  };
}
