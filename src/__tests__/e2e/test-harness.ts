/**
 * E2E Test Harness — ties together the mock exchange, event bus, and event store
 * for end-to-end integration tests.
 */

import { EventBus } from '../../core/event-bus';
import { EventStore, RawDatabase } from '../../core/event-store';
import { MockExchangeAdapter, MockExchangeConfig } from './mock-exchange';
import { Events } from '../../core/events';

// ---------------------------------------------------------------------------
// Mock RawDatabase — stores events in an in-memory array and handles
// the specific SQL patterns that EventStore uses.
// Adapted from src/__tests__/event-driven.test.ts
// ---------------------------------------------------------------------------
export function createMockDb(): RawDatabase {
  const events: any[] = [];
  let autoId = 0;

  return {
    run(sql: string, params?: any[]) {
      if (sql.startsWith('CREATE') || sql.startsWith('create')) return;

      if (sql.includes('INSERT INTO events')) {
        autoId++;
        events.push({
          id: autoId,
          type: params?.[0],
          payload_json: params?.[1],
          trace_id: params?.[2] ?? null,
          timestamp: params?.[3],
          sequence: params?.[4],
        });
        return;
      }

      if (sql.includes('DELETE FROM events')) {
        const ts = params?.[0];
        let i = events.length;
        while (i--) {
          if (events[i].timestamp < ts) {
            events.splice(i, 1);
          }
        }
        return;
      }
    },

    all(sql: string, params?: any[]) {
      let result = [...events];

      if (sql.includes('WHERE')) {
        // Sequence range query
        if (sql.includes('sequence >= ?') && sql.includes('sequence <= ?')) {
          const from = params?.[0];
          const to = params?.[1];
          return result
            .filter(e => e.sequence >= from && e.sequence <= to)
            .sort((a, b) => a.sequence - b.sequence);
        }

        // General query with dynamic conditions
        const conditions: Array<(e: any) => boolean> = [];
        let paramIdx = 0;

        const sqlParts = sql.substring(sql.indexOf('WHERE') + 5);
        const orderIdx = sqlParts.indexOf('ORDER BY');
        const whereClause = orderIdx >= 0 ? sqlParts.substring(0, orderIdx) : sqlParts;

        if (whereClause.includes('type = ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.type === val);
        }
        if (whereClause.includes('timestamp >= ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.timestamp >= val);
        }
        if (whereClause.includes('timestamp <= ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.timestamp <= val);
        }
        if (whereClause.includes('trace_id = ?')) {
          const val = params?.[paramIdx++];
          conditions.push(e => e.trace_id === val);
        }

        result = result.filter(e => conditions.every(cond => cond(e)));
      }

      // Sort by sequence ASC
      result.sort((a, b) => a.sequence - b.sequence);

      // LIMIT and OFFSET
      if (sql.includes('LIMIT ?')) {
        const limitParamCount = (sql.match(/\?/g) || []).length;
        const allParams = params || [];
        const offset = sql.includes('OFFSET ?') ? allParams[limitParamCount - 1] : 0;
        const limit = sql.includes('OFFSET ?') ? allParams[limitParamCount - 2] : allParams[limitParamCount - 1];
        result = result.slice(offset, offset + limit);
      }

      return result;
    },

    get(sql: string, params?: any[]) {
      if (sql.includes('MAX(sequence)')) {
        const max = events.reduce((m: number, e: any) => Math.max(m, e.sequence || 0), 0);
        return { maxSeq: max || null };
      }
      if (sql.includes('COUNT(*)')) {
        if (sql.includes('type = ?') && params && params.length > 0) {
          return { cnt: events.filter(e => e.type === params[0]).length };
        }
        if (sql.includes('timestamp <') && params && params.length > 0) {
          return { cnt: events.filter(e => e.timestamp < params[0]).length };
        }
        return { cnt: events.length };
      }
      return undefined;
    },
  };
}

export class E2ETestHarness {
  readonly bus: EventBus;
  readonly exchange: MockExchangeAdapter;
  readonly eventStore: EventStore;

  private signals: any[] = [];
  private trades: any[] = [];
  private riskAlerts: any[] = [];
  private priceUpdates: any[] = [];

  constructor(exchangeConfig?: MockExchangeConfig) {
    this.bus = new EventBus();
    this.exchange = new MockExchangeAdapter(exchangeConfig);
    const db = createMockDb();
    this.eventStore = new EventStore(db);

    // Subscribe event store to bus — auto-persist matching events
    this.eventStore.subscribe(this.bus, [
      Events.PRICE_UPDATE,
      Events.SIGNAL_GENERATED,
      Events.TRADE_EXECUTED,
      Events.RISK_ALERT,
    ]);

    // Collect events for assertions
    this.bus.on(Events.SIGNAL_GENERATED, (p) => { this.signals.push(p); });
    this.bus.on(Events.TRADE_EXECUTED, (p) => { this.trades.push(p); });
    this.bus.on(Events.RISK_ALERT, (p) => { this.riskAlerts.push(p); });
    this.bus.on(Events.PRICE_UPDATE, (p) => { this.priceUpdates.push(p); });
  }

  /** Simulate a price update event. */
  async emitPrice(pair: string, price: number): Promise<void> {
    await this.bus.emit(Events.PRICE_UPDATE, { pair, price, timestamp: Date.now() });
  }

  /** Simulate a signal generation event. */
  async emitSignal(params: {
    pair: string;
    signal: 'BUY' | 'SELL' | 'HOLD';
    confidence: number;
    strategy: string;
  }): Promise<void> {
    await this.bus.emit(Events.SIGNAL_GENERATED, {
      ...params,
      strength: params.confidence,
      price: 0,
      reason: 'e2e-test',
      timestamp: Date.now(),
    });
  }

  /** Simulate a trade execution event. */
  async emitTrade(params: {
    pair: string;
    side: 'BUY' | 'SELL';
    price: number;
    amount: number;
    strategy: string;
  }): Promise<void> {
    await this.bus.emit(Events.TRADE_EXECUTED, {
      id: `trade-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      ...params,
      valueUSD: params.price * params.amount,
      txHash: '0x' + 'a'.repeat(64),
      timestamp: Date.now(),
    });
  }

  /** Simulate a risk alert event. */
  async emitRiskAlert(params: { type: string; message: string }): Promise<void> {
    await this.bus.emit(Events.RISK_ALERT, { ...params, timestamp: Date.now() });
  }

  // --- Assert helpers ---

  getSignals(): any[] { return [...this.signals]; }
  getTrades(): any[] { return [...this.trades]; }
  getRiskAlerts(): any[] { return [...this.riskAlerts]; }
  getPriceUpdates(): any[] { return [...this.priceUpdates]; }

  getEventCount(type?: string): number {
    return this.eventStore.count(type);
  }

  /** Reset collected events (does not reset event store). */
  reset(): void {
    this.signals.length = 0;
    this.trades.length = 0;
    this.riskAlerts.length = 0;
    this.priceUpdates.length = 0;
  }
}
