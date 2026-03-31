import crypto from 'crypto';

// Simple JWT-like token using HMAC-SHA256

export interface AuthConfig {
  secret: string;          // HMAC secret
  tokenExpiryMs?: number;  // default 3600000 (1 hour)
  refreshExpiryMs?: number; // default 86400000 (24 hours)
}

export interface TokenPayload {
  userId: string;
  role: 'admin' | 'viewer';
  iat: number;    // issued at (ms)
  exp: number;    // expiry (ms)
}

export interface User {
  id: string;
  username: string;
  passwordHash: string;   // SHA-256 hash
  role: 'admin' | 'viewer';
}

export class AuthManager {
  private config: Required<AuthConfig>;
  private users: Map<string, User> = new Map();

  constructor(config: AuthConfig) {
    this.config = {
      secret: config.secret,
      tokenExpiryMs: config.tokenExpiryMs ?? 3600000,
      refreshExpiryMs: config.refreshExpiryMs ?? 86400000,
    };
  }

  // Hash password with SHA-256
  hashPassword(password: string): string {
    return crypto.createHash('sha256').update(password).digest('hex');
  }

  // Register a user
  addUser(username: string, password: string, role: 'admin' | 'viewer' = 'viewer'): User {
    const id = crypto.randomUUID();
    const user: User = {
      id,
      username,
      passwordHash: this.hashPassword(password),
      role,
    };
    this.users.set(username, user);
    return user;
  }

  // Verify password
  verifyPassword(username: string, password: string): User | null {
    const user = this.users.get(username);
    if (!user) return null;
    const hash = this.hashPassword(password);
    if (hash !== user.passwordHash) return null;
    return user;
  }

  // Create a token (simple: base64url(header).base64url(payload).hmac_signature)
  createToken(userId: string, role: 'admin' | 'viewer', expiryMs?: number): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

    const payload: TokenPayload = {
      userId,
      role,
      iat: Date.now(),
      exp: Date.now() + (expiryMs ?? this.config.tokenExpiryMs),
    };
    const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url');

    const signature = crypto
      .createHmac('sha256', this.config.secret)
      .update(`${header}.${payloadStr}`)
      .digest('base64url');

    return `${header}.${payloadStr}.${signature}`;
  }

  // Verify and decode a token
  verifyToken(token: string): TokenPayload | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [header, payloadStr, signature] = parts;

    // Verify signature
    const expectedSig = crypto
      .createHmac('sha256', this.config.secret)
      .update(`${header}.${payloadStr}`)
      .digest('base64url');

    if (signature !== expectedSig) return null;

    // Decode payload
    try {
      const payload: TokenPayload = JSON.parse(Buffer.from(payloadStr, 'base64url').toString());

      // Check expiry
      if (payload.exp < Date.now()) return null;

      return payload;
    } catch {
      return null;
    }
  }

  // Create a refresh token (longer expiry)
  createRefreshToken(userId: string, role: 'admin' | 'viewer'): string {
    return this.createToken(userId, role, this.config.refreshExpiryMs);
  }

  // Login: verify credentials and return tokens
  login(username: string, password: string): { accessToken: string; refreshToken: string; user: { id: string; username: string; role: string } } | null {
    const user = this.verifyPassword(username, password);
    if (!user) return null;

    return {
      accessToken: this.createToken(user.id, user.role),
      refreshToken: this.createRefreshToken(user.id, user.role),
      user: { id: user.id, username: user.username, role: user.role },
    };
  }

  // Refresh: verify refresh token and issue new access token
  refresh(refreshToken: string): { accessToken: string } | null {
    const payload = this.verifyToken(refreshToken);
    if (!payload) return null;

    return {
      accessToken: this.createToken(payload.userId, payload.role),
    };
  }

  getUser(username: string): User | undefined {
    return this.users.get(username);
  }

  removeUser(username: string): boolean {
    return this.users.delete(username);
  }

  getAllUsers(): User[] {
    return Array.from(this.users.values());
  }
}
