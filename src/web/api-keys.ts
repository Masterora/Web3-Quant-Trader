import crypto from 'crypto';

export interface ApiKey {
  id: string;
  name: string;
  key: string;            // the actual API key (shown once on creation)
  keyHash: string;        // SHA-256 hash for storage/comparison
  permissions: ApiKeyPermission[];
  ipWhitelist: string[];  // empty = no restriction
  createdAt: number;
  lastUsedAt: number;
  enabled: boolean;
}

export type ApiKeyPermission = 'read' | 'trade' | 'admin';

export class ApiKeyManager {
  private keys: Map<string, ApiKey> = new Map();  // keyHash -> ApiKey

  // Generate a new API key
  createKey(name: string, permissions: ApiKeyPermission[] = ['read'], ipWhitelist: string[] = []): ApiKey {
    const key = `wqt_${crypto.randomBytes(32).toString('hex')}`;
    const keyHash = crypto.createHash('sha256').update(key).digest('hex');

    const apiKey: ApiKey = {
      id: crypto.randomUUID(),
      name,
      key,       // only available at creation time
      keyHash,
      permissions,
      ipWhitelist,
      createdAt: Date.now(),
      lastUsedAt: 0,
      enabled: true,
    };

    this.keys.set(keyHash, apiKey);
    return apiKey;
  }

  // Validate an API key
  validateKey(key: string, requiredPermission?: ApiKeyPermission, clientIp?: string): ApiKey | null {
    const keyHash = crypto.createHash('sha256').update(key).digest('hex');
    const apiKey = this.keys.get(keyHash);

    if (!apiKey || !apiKey.enabled) return null;

    // Check IP whitelist
    if (apiKey.ipWhitelist.length > 0 && clientIp) {
      if (!apiKey.ipWhitelist.includes(clientIp)) return null;
    }

    // Check permission
    if (requiredPermission && !apiKey.permissions.includes(requiredPermission)) {
      return null;
    }

    // Update last used
    apiKey.lastUsedAt = Date.now();

    return apiKey;
  }

  // Revoke a key by ID
  revokeKey(id: string): boolean {
    for (const [hash, key] of this.keys) {
      if (key.id === id) {
        key.enabled = false;
        return true;
      }
    }
    return false;
  }

  // Delete a key by ID
  deleteKey(id: string): boolean {
    for (const [hash, key] of this.keys) {
      if (key.id === id) {
        this.keys.delete(hash);
        return true;
      }
    }
    return false;
  }

  // Get all keys (without the raw key value)
  getAllKeys(): Omit<ApiKey, 'key'>[] {
    return Array.from(this.keys.values()).map(({ key, ...rest }) => rest);
  }

  // Get key by ID
  getKeyById(id: string): ApiKey | undefined {
    for (const key of this.keys.values()) {
      if (key.id === id) return key;
    }
    return undefined;
  }

  clear(): void {
    this.keys.clear();
  }
}
