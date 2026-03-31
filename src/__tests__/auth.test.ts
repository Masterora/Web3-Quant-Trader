import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import { AuthManager } from '../web/auth';
import type { AuthConfig, TokenPayload, User } from '../web/auth';

describe('AuthManager', () => {
  let auth: AuthManager;
  const secret = 'test-secret-key-for-hmac';

  beforeEach(() => {
    auth = new AuthManager({ secret });
  });

  // ===================== hashPassword =====================

  describe('hashPassword', () => {
    it('should return a consistent SHA-256 hex hash for the same password', () => {
      const hash1 = auth.hashPassword('myPassword123');
      const hash2 = auth.hashPassword('myPassword123');
      expect(hash1).toBe(hash2);
    });

    it('should produce different hashes for different passwords', () => {
      const hash1 = auth.hashPassword('password1');
      const hash2 = auth.hashPassword('password2');
      expect(hash1).not.toBe(hash2);
    });

    it('should produce a 64-character hex string', () => {
      const hash = auth.hashPassword('test');
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('should match Node.js crypto SHA-256 directly', () => {
      const password = 'direct-check';
      const expected = crypto.createHash('sha256').update(password).digest('hex');
      expect(auth.hashPassword(password)).toBe(expected);
    });
  });

  // ===================== addUser =====================

  describe('addUser', () => {
    it('should create a user with hashed password', () => {
      const user = auth.addUser('alice', 'pass123', 'admin');
      expect(user.username).toBe('alice');
      expect(user.role).toBe('admin');
      expect(user.passwordHash).toBe(auth.hashPassword('pass123'));
      expect(user.id).toBeDefined();
    });

    it('should default role to viewer', () => {
      const user = auth.addUser('bob', 'pass');
      expect(user.role).toBe('viewer');
    });

    it('should store password as hash, not plaintext', () => {
      const user = auth.addUser('carol', 'secret');
      expect(user.passwordHash).not.toBe('secret');
      expect(user.passwordHash).toBe(auth.hashPassword('secret'));
    });

    it('should generate unique IDs for different users', () => {
      const u1 = auth.addUser('user1', 'pass');
      const u2 = auth.addUser('user2', 'pass');
      expect(u1.id).not.toBe(u2.id);
    });
  });

  // ===================== verifyPassword =====================

  describe('verifyPassword', () => {
    beforeEach(() => {
      auth.addUser('alice', 'correctPassword', 'admin');
    });

    it('should return user for correct password', () => {
      const user = auth.verifyPassword('alice', 'correctPassword');
      expect(user).not.toBeNull();
      expect(user!.username).toBe('alice');
    });

    it('should return null for wrong password', () => {
      const user = auth.verifyPassword('alice', 'wrongPassword');
      expect(user).toBeNull();
    });

    it('should return null for non-existent user', () => {
      const user = auth.verifyPassword('nonexistent', 'anyPassword');
      expect(user).toBeNull();
    });
  });

  // ===================== createToken =====================

  describe('createToken', () => {
    it('should return a JWT-like string with 3 parts', () => {
      const token = auth.createToken('user-123', 'admin');
      const parts = token.split('.');
      expect(parts.length).toBe(3);
    });

    it('should encode header with HS256 algorithm', () => {
      const token = auth.createToken('user-123', 'admin');
      const headerStr = Buffer.from(token.split('.')[0], 'base64url').toString();
      const header = JSON.parse(headerStr);
      expect(header.alg).toBe('HS256');
      expect(header.typ).toBe('JWT');
    });

    it('should include correct userId and role in payload', () => {
      const token = auth.createToken('user-456', 'viewer');
      const payloadStr = Buffer.from(token.split('.')[1], 'base64url').toString();
      const payload = JSON.parse(payloadStr);
      expect(payload.userId).toBe('user-456');
      expect(payload.role).toBe('viewer');
    });

    it('should include iat and exp in payload', () => {
      const token = auth.createToken('user-789', 'admin');
      const payloadStr = Buffer.from(token.split('.')[1], 'base64url').toString();
      const payload = JSON.parse(payloadStr);
      expect(payload.iat).toBeDefined();
      expect(payload.exp).toBeDefined();
      expect(payload.exp).toBeGreaterThan(payload.iat);
    });

    it('should use custom expiryMs when provided', () => {
      const token = auth.createToken('user-1', 'admin', 5000);
      const payloadStr = Buffer.from(token.split('.')[1], 'base64url').toString();
      const payload = JSON.parse(payloadStr);
      expect(payload.exp - payload.iat).toBe(5000);
    });
  });

  // ===================== verifyToken =====================

  describe('verifyToken', () => {
    it('should return payload for a valid token', () => {
      const token = auth.createToken('user-100', 'admin');
      const payload = auth.verifyToken(token);
      expect(payload).not.toBeNull();
      expect(payload!.userId).toBe('user-100');
      expect(payload!.role).toBe('admin');
    });

    it('should return null for a tampered token (modified payload)', () => {
      const token = auth.createToken('user-100', 'admin');
      const parts = token.split('.');
      // Tamper with the payload
      const tamperedPayload = Buffer.from(JSON.stringify({
        userId: 'hacker',
        role: 'admin',
        iat: Date.now(),
        exp: Date.now() + 9999999,
      })).toString('base64url');
      const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
      expect(auth.verifyToken(tamperedToken)).toBeNull();
    });

    it('should return null for a tampered signature', () => {
      const token = auth.createToken('user-100', 'admin');
      const tampered = token.slice(0, -5) + 'XXXXX';
      expect(auth.verifyToken(tampered)).toBeNull();
    });

    it('should return null for expired token', () => {
      vi.useFakeTimers();
      try {
        const token = auth.createToken('user-100', 'admin', 1000); // 1 second expiry
        // Advance time past expiry
        vi.advanceTimersByTime(2000);
        expect(auth.verifyToken(token)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('should return payload for token that has not yet expired', () => {
      vi.useFakeTimers();
      try {
        const token = auth.createToken('user-100', 'admin', 5000);
        vi.advanceTimersByTime(3000); // still within 5s window
        const payload = auth.verifyToken(token);
        expect(payload).not.toBeNull();
        expect(payload!.userId).toBe('user-100');
      } finally {
        vi.useRealTimers();
      }
    });

    it('should return null for malformed token (not 3 parts)', () => {
      expect(auth.verifyToken('only.two')).toBeNull();
      expect(auth.verifyToken('single')).toBeNull();
      expect(auth.verifyToken('')).toBeNull();
    });

    it('should return null for token with invalid base64url payload', () => {
      const token = auth.createToken('user-100', 'admin');
      const parts = token.split('.');
      // Replace payload with invalid base64url content that decodes to non-JSON
      const badPayload = Buffer.from('not-json!!!').toString('base64url');
      const sig = crypto
        .createHmac('sha256', secret)
        .update(`${parts[0]}.${badPayload}`)
        .digest('base64url');
      const badToken = `${parts[0]}.${badPayload}.${sig}`;
      expect(auth.verifyToken(badToken)).toBeNull();
    });
  });

  // ===================== Different secrets =====================

  describe('different secrets', () => {
    it('should produce different signatures for different secrets', () => {
      const auth2 = new AuthManager({ secret: 'different-secret' });
      const token1 = auth.createToken('user-1', 'admin');
      const token2 = auth2.createToken('user-1', 'admin');

      const sig1 = token1.split('.')[2];
      const sig2 = token2.split('.')[2];
      expect(sig1).not.toBe(sig2);
    });

    it('should not verify a token created with a different secret', () => {
      const auth2 = new AuthManager({ secret: 'other-secret' });
      const token = auth.createToken('user-1', 'admin');
      expect(auth2.verifyToken(token)).toBeNull();
    });
  });

  // ===================== login =====================

  describe('login', () => {
    beforeEach(() => {
      auth.addUser('alice', 'pass123', 'admin');
    });

    it('should return tokens and user info for correct credentials', () => {
      const result = auth.login('alice', 'pass123');
      expect(result).not.toBeNull();
      expect(result!.accessToken).toBeDefined();
      expect(result!.refreshToken).toBeDefined();
      expect(result!.user.username).toBe('alice');
      expect(result!.user.role).toBe('admin');
    });

    it('should return null for wrong password', () => {
      expect(auth.login('alice', 'wrong')).toBeNull();
    });

    it('should return null for non-existent user', () => {
      expect(auth.login('nobody', 'pass')).toBeNull();
    });

    it('should return verifiable access and refresh tokens', () => {
      const result = auth.login('alice', 'pass123')!;
      const accessPayload = auth.verifyToken(result.accessToken);
      const refreshPayload = auth.verifyToken(result.refreshToken);
      expect(accessPayload).not.toBeNull();
      expect(refreshPayload).not.toBeNull();
      expect(accessPayload!.userId).toBe(result.user.id);
      expect(refreshPayload!.userId).toBe(result.user.id);
    });

    it('should produce refresh token with longer expiry than access token', () => {
      const result = auth.login('alice', 'pass123')!;
      const accessPayload = auth.verifyToken(result.accessToken)!;
      const refreshPayload = auth.verifyToken(result.refreshToken)!;
      expect(refreshPayload.exp - refreshPayload.iat).toBeGreaterThan(
        accessPayload.exp - accessPayload.iat,
      );
    });
  });

  // ===================== refresh =====================

  describe('refresh', () => {
    it('should return a new access token for a valid refresh token', () => {
      auth.addUser('alice', 'pass', 'viewer');
      const loginResult = auth.login('alice', 'pass')!;
      const refreshResult = auth.refresh(loginResult.refreshToken);
      expect(refreshResult).not.toBeNull();
      expect(refreshResult!.accessToken).toBeDefined();

      const payload = auth.verifyToken(refreshResult!.accessToken);
      expect(payload).not.toBeNull();
      expect(payload!.role).toBe('viewer');
    });

    it('should return null for an expired refresh token', () => {
      vi.useFakeTimers();
      try {
        // Create auth with short refresh expiry
        const shortAuth = new AuthManager({ secret, refreshExpiryMs: 2000 });
        shortAuth.addUser('alice', 'pass', 'admin');
        const loginResult = shortAuth.login('alice', 'pass')!;

        vi.advanceTimersByTime(3000); // past refresh expiry
        expect(shortAuth.refresh(loginResult.refreshToken)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('should return null for an invalid refresh token', () => {
      expect(auth.refresh('invalid.token.here')).toBeNull();
    });
  });

  // ===================== User management =====================

  describe('user management', () => {
    it('getUser should return user by username', () => {
      auth.addUser('dave', 'pass', 'viewer');
      const user = auth.getUser('dave');
      expect(user).toBeDefined();
      expect(user!.username).toBe('dave');
    });

    it('getUser should return undefined for non-existent user', () => {
      expect(auth.getUser('ghost')).toBeUndefined();
    });

    it('removeUser should delete a user', () => {
      auth.addUser('eve', 'pass', 'admin');
      expect(auth.removeUser('eve')).toBe(true);
      expect(auth.getUser('eve')).toBeUndefined();
    });

    it('removeUser should return false for non-existent user', () => {
      expect(auth.removeUser('ghost')).toBe(false);
    });

    it('getAllUsers should return all registered users', () => {
      auth.addUser('u1', 'p1', 'admin');
      auth.addUser('u2', 'p2', 'viewer');
      auth.addUser('u3', 'p3', 'viewer');
      const users = auth.getAllUsers();
      expect(users.length).toBe(3);
      const names = users.map(u => u.username).sort();
      expect(names).toEqual(['u1', 'u2', 'u3']);
    });

    it('getAllUsers should return empty array when no users', () => {
      expect(auth.getAllUsers()).toEqual([]);
    });
  });

  // ===================== Config defaults =====================

  describe('config defaults', () => {
    it('should default tokenExpiryMs to 3600000 (1 hour)', () => {
      const token = auth.createToken('user-1', 'admin');
      const payloadStr = Buffer.from(token.split('.')[1], 'base64url').toString();
      const payload = JSON.parse(payloadStr);
      expect(payload.exp - payload.iat).toBe(3600000);
    });

    it('should use custom tokenExpiryMs', () => {
      const customAuth = new AuthManager({ secret, tokenExpiryMs: 60000 });
      const token = customAuth.createToken('user-1', 'admin');
      const payloadStr = Buffer.from(token.split('.')[1], 'base64url').toString();
      const payload = JSON.parse(payloadStr);
      expect(payload.exp - payload.iat).toBe(60000);
    });

    it('should default refreshExpiryMs to 86400000 (24 hours)', () => {
      const refreshToken = auth.createRefreshToken('user-1', 'admin');
      const payloadStr = Buffer.from(refreshToken.split('.')[1], 'base64url').toString();
      const payload = JSON.parse(payloadStr);
      expect(payload.exp - payload.iat).toBe(86400000);
    });
  });
});
