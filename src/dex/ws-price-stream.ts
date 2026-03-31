import { EventEmitter } from 'events';
import { WebSocket } from 'ws';
import { getLogger } from '../utils/logger';

export interface WsPriceStreamConfig {
  url: string;
  pairs: string[];
  parseMessage: (data: any) => { pair: string; price: number; volume?: number; timestamp: number } | null;
  pingIntervalMs?: number;  // default 30000
  staleTimeoutMs?: number;  // default 60000 (reconnect if no data)
}

export interface WsPriceStreamStatus {
  connected: boolean;
  reconnectAttempts: number;
  lastMessageAt: number;
}

export class WsPriceStream extends EventEmitter {
  private ws: WebSocket | null = null;
  private reconnectAttempts = 0;
  private maxReconnectDelay = 30000;
  private pingTimer: NodeJS.Timeout | null = null;
  private staleTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isConnecting = false;
  private isStopped = false;
  private lastMessageAt = 0;
  private logger = getLogger();

  constructor(private config: WsPriceStreamConfig) {
    super();
  }

  connect(): void {
    if (this.isConnecting || this.isStopped) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.isConnecting = true;

    try {
      this.ws = new WebSocket(this.config.url);
    } catch (err) {
      this.isConnecting = false;
      this.logger.error(`WsPriceStream: failed to create WebSocket: ${(err as Error).message}`);
      this.emit('error', err);
      this.scheduleReconnect();
      return;
    }

    this.ws.on('open', () => {
      this.isConnecting = false;
      this.reconnectAttempts = 0;
      this.lastMessageAt = Date.now();
      this.logger.info(`WsPriceStream: connected to ${this.config.url}`);
      this.emit('connected');
      this.startPingInterval();
      this.resetStaleTimer();
    });

    this.ws.on('message', (data: any) => {
      this.lastMessageAt = Date.now();
      this.resetStaleTimer();

      try {
        const parsed = JSON.parse(data.toString());
        const result = this.config.parseMessage(parsed);
        if (result) {
          this.emit('price', result);
        }
      } catch (err) {
        this.logger.debug(`WsPriceStream: failed to parse message: ${(err as Error).message}`);
      }
    });

    this.ws.on('error', (err: Error) => {
      this.logger.warn(`WsPriceStream: WebSocket error: ${err.message}`);
      this.emit('error', err);
      // Let the 'close' handler deal with reconnection
    });

    this.ws.on('close', (code: number, reason: Buffer) => {
      this.isConnecting = false;
      this.clearTimers();
      this.logger.info(`WsPriceStream: disconnected (code: ${code}, reason: ${reason.toString()})`);
      this.emit('disconnected', { code, reason: reason.toString() });

      if (!this.isStopped) {
        this.scheduleReconnect();
      }
    });

    this.ws.on('pong', () => {
      this.logger.debug('WsPriceStream: received pong');
    });
  }

  disconnect(): void {
    this.isStopped = true;
    this.clearTimers();

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Client disconnect');
        }
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }

    this.isConnecting = false;
    this.logger.info('WsPriceStream: disconnected by client');
  }

  getStatus(): WsPriceStreamStatus {
    return {
      connected: this.ws !== null && this.ws.readyState === WebSocket.OPEN,
      reconnectAttempts: this.reconnectAttempts,
      lastMessageAt: this.lastMessageAt,
    };
  }

  private scheduleReconnect(): void {
    if (this.isStopped) return;

    // Exponential backoff: min(1000 * 2^attempts, 30000) + random jitter (0-1000ms)
    const baseDelay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), this.maxReconnectDelay);
    const jitter = Math.floor(Math.random() * 1000);
    const delay = baseDelay + jitter;

    this.reconnectAttempts++;
    this.logger.info(`WsPriceStream: reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isStopped) {
        this.connect();
      }
    }, delay);
  }

  private startPingInterval(): void {
    const pingMs = this.config.pingIntervalMs ?? 30000;
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.ping();
        } catch (err) {
          this.logger.debug(`WsPriceStream: ping failed: ${(err as Error).message}`);
        }
      }
    }, pingMs);
  }

  private resetStaleTimer(): void {
    if (this.staleTimer) {
      clearTimeout(this.staleTimer);
    }

    const staleMs = this.config.staleTimeoutMs ?? 60000;
    this.staleTimer = setTimeout(() => {
      this.logger.warn('WsPriceStream: connection stale (no data), forcing reconnect');
      // Force close so the close handler will trigger a reconnect
      if (this.ws) {
        try {
          this.ws.close(4000, 'Stale connection');
        } catch {
          // If close fails, clean up manually and reconnect
          this.ws = null;
          this.clearTimers();
          if (!this.isStopped) {
            this.scheduleReconnect();
          }
        }
      }
    }, staleMs);
  }

  private clearTimers(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.staleTimer) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
  }
}
