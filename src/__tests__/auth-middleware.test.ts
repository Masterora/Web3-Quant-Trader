import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createAuthMiddleware } from '../web/auth-middleware';
import type { AuthMiddlewareConfig } from '../web/auth-middleware';
import type { AuthManager, TokenPayload } from '../web/auth';
import type { ApiKeyManager, ApiKey } from '../web/api-keys';

// Helpers to create mock req/res/next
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

const mockNext = () => vi.fn();

// Create a mock AuthManager
function createMockAuthManager(overrides: Partial<AuthManager> = {}): AuthManager {
  return {
    verifyToken: vi.fn().mockReturnValue(null),
    login: vi.fn().mockReturnValue(null),
    refresh: vi.fn().mockReturnValue(null),
    hashPassword: vi.fn().mockReturnValue('hash'),
    createToken: vi.fn().mockReturnValue('token'),
    createRefreshToken: vi.fn().mockReturnValue('refresh'),
    addUser: vi.fn(),
    verifyPassword: vi.fn(),
    getUser: vi.fn(),
    removeUser: vi.fn(),
    getAllUsers: vi.fn(),
    ...overrides,
  } as any;
}

// Create a mock ApiKeyManager
function createMockApiKeyManager(overrides: Partial<ApiKeyManager> = {}): ApiKeyManager {
  return {
    validateKey: vi.fn().mockReturnValue(null),
    createKey: vi.fn(),
    revokeKey: vi.fn(),
    deleteKey: vi.fn(),
    getAllKeys: vi.fn().mockReturnValue([]),
    getKeyById: vi.fn(),
    clear: vi.fn(),
    ...overrides,
  } as any;
}

describe('Auth Middleware', () => {
  // ===================== Public paths =====================

  describe('public paths', () => {
    it('should bypass auth for /health', () => {
      const middleware = createAuthMiddleware({ authManager: createMockAuthManager() });
      const req = mockReq({ path: '/health' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('should bypass auth for /metrics', () => {
      const middleware = createAuthMiddleware({ authManager: createMockAuthManager() });
      const req = mockReq({ path: '/metrics' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('should bypass auth for subpaths of public paths (e.g. /health/live)', () => {
      const middleware = createAuthMiddleware({ authManager: createMockAuthManager() });
      const req = mockReq({ path: '/health/live' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
    });

    it('should support custom public paths', () => {
      const middleware = createAuthMiddleware({
        authManager: createMockAuthManager(),
        publicPaths: ['/public', '/open'],
      });
      const req = mockReq({ path: '/public/data' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
    });

    it('should not bypass auth for non-public paths', () => {
      const middleware = createAuthMiddleware({ authManager: createMockAuthManager() });
      const req = mockReq({ path: '/api/status' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  // ===================== JWT Bearer token =====================

  describe('Bearer token auth', () => {
    it('should call next() for valid JWT token', () => {
      const payload: TokenPayload = { userId: 'user-1', role: 'admin', iat: Date.now(), exp: Date.now() + 3600000 };
      const authManager = createMockAuthManager({
        verifyToken: vi.fn().mockReturnValue(payload),
      });
      const middleware = createAuthMiddleware({ authManager });
      const req = mockReq({ path: '/api/status', headers: { authorization: 'Bearer valid-token' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
      expect(authManager.verifyToken).toHaveBeenCalledWith('valid-token');
    });

    it('should attach user payload to request for valid JWT', () => {
      const payload: TokenPayload = { userId: 'user-1', role: 'admin', iat: Date.now(), exp: Date.now() + 3600000 };
      const authManager = createMockAuthManager({
        verifyToken: vi.fn().mockReturnValue(payload),
      });
      const middleware = createAuthMiddleware({ authManager });
      const req = mockReq({ path: '/api/status', headers: { authorization: 'Bearer valid-token' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect((req as any).user).toEqual(payload);
    });

    it('should return 401 for invalid JWT token', () => {
      const authManager = createMockAuthManager({
        verifyToken: vi.fn().mockReturnValue(null),
      });
      const middleware = createAuthMiddleware({ authManager });
      const req = mockReq({ path: '/api/status', headers: { authorization: 'Bearer invalid-token' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Unauthorized' });
    });

    it('should ignore non-Bearer authorization headers', () => {
      const authManager = createMockAuthManager();
      const middleware = createAuthMiddleware({ authManager });
      const req = mockReq({ path: '/api/status', headers: { authorization: 'Basic dXNlcjpwYXNz' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(authManager.verifyToken).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  // ===================== API key auth =====================

  describe('API key auth', () => {
    it('should call next() for valid API key', () => {
      const apiKeyResult: Partial<ApiKey> = {
        id: 'key-1', name: 'test', permissions: ['read'], enabled: true,
      };
      const apiKeyManager = createMockApiKeyManager({
        validateKey: vi.fn().mockReturnValue(apiKeyResult),
      });
      const middleware = createAuthMiddleware({ apiKeyManager });
      const req = mockReq({ path: '/api/status', headers: { 'x-api-key': 'wqt_valid' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
      expect(apiKeyManager.validateKey).toHaveBeenCalledWith('wqt_valid', undefined, '127.0.0.1');
    });

    it('should attach apiKey info to request for valid API key', () => {
      const apiKeyResult: Partial<ApiKey> = {
        id: 'key-1', name: 'test', permissions: ['read'], enabled: true,
      };
      const apiKeyManager = createMockApiKeyManager({
        validateKey: vi.fn().mockReturnValue(apiKeyResult),
      });
      const middleware = createAuthMiddleware({ apiKeyManager });
      const req = mockReq({ path: '/api/status', headers: { 'x-api-key': 'wqt_valid' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect((req as any).apiKey).toEqual(apiKeyResult);
    });

    it('should return 401 for invalid API key', () => {
      const apiKeyManager = createMockApiKeyManager({
        validateKey: vi.fn().mockReturnValue(null),
      });
      const middleware = createAuthMiddleware({ apiKeyManager });
      const req = mockReq({ path: '/api/status', headers: { 'x-api-key': 'wqt_invalid' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  // ===================== Legacy dashboard password =====================

  describe('legacy dashboard password', () => {
    it('should call next() for correct password in query param', () => {
      const middleware = createAuthMiddleware({ dashboardPassword: 'secret123' });
      const req = mockReq({ path: '/api/status', query: { password: 'secret123' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
    });

    it('should call next() for correct password in cookie', () => {
      const middleware = createAuthMiddleware({ dashboardPassword: 'secret123' });
      const req = mockReq({ path: '/api/status', cookies: { password: 'secret123' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
    });

    it('should return 401 for wrong dashboard password', () => {
      const middleware = createAuthMiddleware({ dashboardPassword: 'secret123' });
      const req = mockReq({ path: '/api/status', query: { password: 'wrong' } });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it('should return 401 when no password provided but dashboard password is set', () => {
      const middleware = createAuthMiddleware({ dashboardPassword: 'secret123' });
      const req = mockReq({ path: '/api/status' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  // ===================== No auth configured (open access) =====================

  describe('no auth configured', () => {
    it('should call next() when no auth mechanisms are configured', () => {
      const middleware = createAuthMiddleware({});
      const req = mockReq({ path: '/api/status' });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
    });
  });

  // ===================== Precedence =====================

  describe('auth precedence', () => {
    it('should prefer Bearer token over API key when both are present and valid', () => {
      const payload: TokenPayload = { userId: 'user-1', role: 'admin', iat: Date.now(), exp: Date.now() + 3600000 };
      const authManager = createMockAuthManager({
        verifyToken: vi.fn().mockReturnValue(payload),
      });
      const apiKeyResult: Partial<ApiKey> = {
        id: 'key-1', name: 'test', permissions: ['read'], enabled: true,
      };
      const apiKeyManager = createMockApiKeyManager({
        validateKey: vi.fn().mockReturnValue(apiKeyResult),
      });

      const middleware = createAuthMiddleware({ authManager, apiKeyManager });
      const req = mockReq({
        path: '/api/status',
        headers: {
          authorization: 'Bearer valid-jwt',
          'x-api-key': 'wqt_valid',
        },
      });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
      expect((req as any).user).toEqual(payload);
      // apiKey should NOT be set since Bearer took precedence
      expect((req as any).apiKey).toBeUndefined();
    });

    it('should fall back to API key when Bearer token is invalid', () => {
      const authManager = createMockAuthManager({
        verifyToken: vi.fn().mockReturnValue(null),
      });
      const apiKeyResult: Partial<ApiKey> = {
        id: 'key-1', name: 'test', permissions: ['read'], enabled: true,
      };
      const apiKeyManager = createMockApiKeyManager({
        validateKey: vi.fn().mockReturnValue(apiKeyResult),
      });

      const middleware = createAuthMiddleware({ authManager, apiKeyManager });
      const req = mockReq({
        path: '/api/status',
        headers: {
          authorization: 'Bearer bad-jwt',
          'x-api-key': 'wqt_valid',
        },
      });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
      expect((req as any).apiKey).toEqual(apiKeyResult);
      expect((req as any).user).toBeUndefined();
    });

    it('should fall back to dashboard password when both JWT and API key fail', () => {
      const authManager = createMockAuthManager({
        verifyToken: vi.fn().mockReturnValue(null),
      });
      const apiKeyManager = createMockApiKeyManager({
        validateKey: vi.fn().mockReturnValue(null),
      });

      const middleware = createAuthMiddleware({
        authManager,
        apiKeyManager,
        dashboardPassword: 'secret123',
      });
      const req = mockReq({
        path: '/api/status',
        headers: {
          authorization: 'Bearer bad',
          'x-api-key': 'wqt_bad',
        },
        query: { password: 'secret123' },
      });
      const res = mockRes();
      const next = mockNext();

      middleware(req as any, res as any, next);

      expect(next).toHaveBeenCalled();
    });
  });
});
