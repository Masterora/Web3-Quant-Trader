import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import { ApiKeyManager } from '../web/api-keys';
import type { ApiKey, ApiKeyPermission } from '../web/api-keys';

describe('ApiKeyManager', () => {
  let manager: ApiKeyManager;

  beforeEach(() => {
    manager = new ApiKeyManager();
  });

  // ===================== createKey =====================

  describe('createKey', () => {
    it('should return a key with wqt_ prefix', () => {
      const apiKey = manager.createKey('test-key');
      expect(apiKey.key.startsWith('wqt_')).toBe(true);
    });

    it('should return a key with correct length (wqt_ + 64 hex chars)', () => {
      const apiKey = manager.createKey('test-key');
      // wqt_ prefix (4 chars) + 32 bytes hex (64 chars) = 68 chars
      expect(apiKey.key.length).toBe(68);
    });

    it('should set keyHash as SHA-256 of the raw key', () => {
      const apiKey = manager.createKey('test-key');
      const expectedHash = crypto.createHash('sha256').update(apiKey.key).digest('hex');
      expect(apiKey.keyHash).toBe(expectedHash);
    });

    it('should default permissions to [read]', () => {
      const apiKey = manager.createKey('test-key');
      expect(apiKey.permissions).toEqual(['read']);
    });

    it('should accept custom permissions', () => {
      const apiKey = manager.createKey('admin-key', ['read', 'trade', 'admin']);
      expect(apiKey.permissions).toEqual(['read', 'trade', 'admin']);
    });

    it('should default ipWhitelist to empty array', () => {
      const apiKey = manager.createKey('test-key');
      expect(apiKey.ipWhitelist).toEqual([]);
    });

    it('should accept custom ipWhitelist', () => {
      const apiKey = manager.createKey('test-key', ['read'], ['192.168.1.1', '10.0.0.1']);
      expect(apiKey.ipWhitelist).toEqual(['192.168.1.1', '10.0.0.1']);
    });

    it('should set enabled to true', () => {
      const apiKey = manager.createKey('test-key');
      expect(apiKey.enabled).toBe(true);
    });

    it('should set lastUsedAt to 0', () => {
      const apiKey = manager.createKey('test-key');
      expect(apiKey.lastUsedAt).toBe(0);
    });

    it('should set createdAt to current time', () => {
      const before = Date.now();
      const apiKey = manager.createKey('test-key');
      const after = Date.now();
      expect(apiKey.createdAt).toBeGreaterThanOrEqual(before);
      expect(apiKey.createdAt).toBeLessThanOrEqual(after);
    });

    it('should generate unique IDs for different keys', () => {
      const k1 = manager.createKey('key-1');
      const k2 = manager.createKey('key-2');
      expect(k1.id).not.toBe(k2.id);
      expect(k1.key).not.toBe(k2.key);
    });

    it('should store the name correctly', () => {
      const apiKey = manager.createKey('my-trading-bot');
      expect(apiKey.name).toBe('my-trading-bot');
    });
  });

  // ===================== validateKey =====================

  describe('validateKey', () => {
    it('should return apiKey for a valid key', () => {
      const created = manager.createKey('test-key');
      const validated = manager.validateKey(created.key);
      expect(validated).not.toBeNull();
      expect(validated!.id).toBe(created.id);
    });

    it('should return null for an invalid key', () => {
      expect(manager.validateKey('wqt_invalid_key_that_does_not_exist')).toBeNull();
    });

    it('should return null for a disabled key', () => {
      const created = manager.createKey('test-key');
      manager.revokeKey(created.id);
      expect(manager.validateKey(created.key)).toBeNull();
    });

    it('should pass IP whitelist check for allowed IP', () => {
      const created = manager.createKey('test-key', ['read'], ['192.168.1.1']);
      const result = manager.validateKey(created.key, undefined, '192.168.1.1');
      expect(result).not.toBeNull();
    });

    it('should fail IP whitelist check for disallowed IP', () => {
      const created = manager.createKey('test-key', ['read'], ['192.168.1.1']);
      const result = manager.validateKey(created.key, undefined, '10.0.0.1');
      expect(result).toBeNull();
    });

    it('should allow any IP when whitelist is empty', () => {
      const created = manager.createKey('test-key', ['read'], []);
      const result = manager.validateKey(created.key, undefined, '1.2.3.4');
      expect(result).not.toBeNull();
    });

    it('should pass permission check when key has required permission', () => {
      const created = manager.createKey('trade-key', ['read', 'trade']);
      const result = manager.validateKey(created.key, 'trade');
      expect(result).not.toBeNull();
    });

    it('should fail permission check when key lacks required permission', () => {
      const created = manager.createKey('read-only', ['read']);
      const result = manager.validateKey(created.key, 'admin');
      expect(result).toBeNull();
    });

    it('should update lastUsedAt on successful validation', () => {
      const created = manager.createKey('test-key');
      expect(created.lastUsedAt).toBe(0);

      const before = Date.now();
      manager.validateKey(created.key);
      const after = Date.now();

      const updated = manager.getKeyById(created.id)!;
      expect(updated.lastUsedAt).toBeGreaterThanOrEqual(before);
      expect(updated.lastUsedAt).toBeLessThanOrEqual(after);
    });

    it('should not update lastUsedAt on failed validation', () => {
      const created = manager.createKey('test-key');
      manager.validateKey('invalid-key');
      expect(created.lastUsedAt).toBe(0);
    });

    it('should allow validation without clientIp even when whitelist is set', () => {
      // When clientIp is undefined, the IP check is skipped
      const created = manager.createKey('test-key', ['read'], ['192.168.1.1']);
      const result = manager.validateKey(created.key, undefined, undefined);
      expect(result).not.toBeNull();
    });
  });

  // ===================== revokeKey =====================

  describe('revokeKey', () => {
    it('should mark key as disabled by ID', () => {
      const created = manager.createKey('test-key');
      expect(manager.revokeKey(created.id)).toBe(true);
      const key = manager.getKeyById(created.id);
      expect(key!.enabled).toBe(false);
    });

    it('should return false for non-existent ID', () => {
      expect(manager.revokeKey('non-existent-id')).toBe(false);
    });

    it('should make the key fail validation after revocation', () => {
      const created = manager.createKey('test-key');
      manager.revokeKey(created.id);
      expect(manager.validateKey(created.key)).toBeNull();
    });
  });

  // ===================== deleteKey =====================

  describe('deleteKey', () => {
    it('should remove key entirely', () => {
      const created = manager.createKey('test-key');
      expect(manager.deleteKey(created.id)).toBe(true);
      expect(manager.getKeyById(created.id)).toBeUndefined();
    });

    it('should return false for non-existent ID', () => {
      expect(manager.deleteKey('non-existent-id')).toBe(false);
    });

    it('should remove from getAllKeys', () => {
      const created = manager.createKey('test-key');
      manager.deleteKey(created.id);
      expect(manager.getAllKeys().length).toBe(0);
    });
  });

  // ===================== getAllKeys =====================

  describe('getAllKeys', () => {
    it('should return keys without raw key field', () => {
      manager.createKey('key-1');
      manager.createKey('key-2');
      const allKeys = manager.getAllKeys();
      expect(allKeys.length).toBe(2);
      for (const k of allKeys) {
        expect(k).not.toHaveProperty('key');
        expect(k.keyHash).toBeDefined();
        expect(k.name).toBeDefined();
      }
    });

    it('should return empty array when no keys exist', () => {
      expect(manager.getAllKeys()).toEqual([]);
    });
  });

  // ===================== getKeyById =====================

  describe('getKeyById', () => {
    it('should find key by ID', () => {
      const created = manager.createKey('test-key');
      const found = manager.getKeyById(created.id);
      expect(found).toBeDefined();
      expect(found!.id).toBe(created.id);
      expect(found!.name).toBe('test-key');
    });

    it('should return undefined for non-existent ID', () => {
      expect(manager.getKeyById('no-such-id')).toBeUndefined();
    });
  });

  // ===================== Multiple keys =====================

  describe('multiple keys', () => {
    it('should manage multiple keys independently', () => {
      const k1 = manager.createKey('key-1', ['read']);
      const k2 = manager.createKey('key-2', ['read', 'trade']);
      const k3 = manager.createKey('key-3', ['admin']);

      // Validate each independently
      expect(manager.validateKey(k1.key, 'read')).not.toBeNull();
      expect(manager.validateKey(k1.key, 'trade')).toBeNull();

      expect(manager.validateKey(k2.key, 'trade')).not.toBeNull();

      // Revoke k2, k1 and k3 should still work
      manager.revokeKey(k2.id);
      expect(manager.validateKey(k2.key)).toBeNull();
      expect(manager.validateKey(k1.key)).not.toBeNull();
      expect(manager.validateKey(k3.key, 'admin')).not.toBeNull();
    });
  });

  // ===================== clear =====================

  describe('clear', () => {
    it('should empty all keys', () => {
      manager.createKey('key-1');
      manager.createKey('key-2');
      manager.createKey('key-3');
      expect(manager.getAllKeys().length).toBe(3);

      manager.clear();
      expect(manager.getAllKeys().length).toBe(0);
    });

    it('should make previously valid keys fail validation', () => {
      const created = manager.createKey('test-key');
      manager.clear();
      expect(manager.validateKey(created.key)).toBeNull();
    });
  });
});
