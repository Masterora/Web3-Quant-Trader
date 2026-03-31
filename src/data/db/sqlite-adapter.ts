import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import path from 'path';
import fs from 'fs';
import { getLogger } from '../../utils/logger';
import type { Candle, Trade, Position, PortfolioSnapshot } from '../../utils/types';
import type { ExchangeOrder } from '../../exchanges/interfaces';
import type { IDatabase, RiskState, SignalRecord, DailyStats, GridOrder } from './interface';
import { MigrationRunner } from './migration-runner';
import { migration004 } from './migrations/004_add_checkpoints_table';
import { migration005 } from './migrations/005_event_store';

/**
 * SQLite adapter implementing IDatabase via sql.js (WASM).
 */
export class SqliteAdapter implements IDatabase {
  private db: SqlJsDatabase | null = null;
  private dbPath: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private logger = getLogger();

  constructor(dbPath?: string) {
    this.dbPath = dbPath || path.join(process.cwd(), 'data', 'trader.db');
  }

  async initialize(): Promise<void> {
    if (this.db) return;

    const SQL = await initSqlJs();
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (fs.existsSync(this.dbPath)) {
      const buffer = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(buffer);
    } else {
      this.db = new SQL.Database();
    }

    this.createTables();
    new MigrationRunner(this.db).run([migration004, migration005]);
    this.saveTimer = setInterval(() => this.save(), 30000);
    this.logger.info(`SQLite database initialized at ${this.dbPath}`);
  }

  close(): void {
    if (this.saveTimer) clearInterval(this.saveTimer);
    this.save();
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  transaction(fn: () => void): void {
    const db = this.getDb();
    db.run('BEGIN');
    try {
      fn();
      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }
  }

  saveToDisk(): void {
    this.save();
  }

  private save(): void {
    if (!this.db || !this.dbPath) return;
    try {
      const data = this.db.export();
      const tmpPath = `${this.dbPath}.tmp`;
      fs.writeFileSync(tmpPath, Buffer.from(data));
      try {
        fs.renameSync(tmpPath, this.dbPath);
      } catch {
        // On Windows, rename can fail with EPERM if the target is briefly locked.
        // Fall back to copy + delete.
        fs.copyFileSync(tmpPath, this.dbPath);
        try { fs.unlinkSync(tmpPath); } catch { /* ignore cleanup error */ }
      }
    } catch (err) {
      this.logger.error(`DB save failed: ${err}`);
    }
  }

  private getDb(): SqlJsDatabase {
    if (!this.db) throw new Error('Database not initialized');
    return this.db;
  }

  private queryAll(sql: string, params: any[] = []): any[] {
    const db = this.getDb();
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const results: any[] = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
  }

  private queryOne(sql: string, params: any[] = []): any | null {
    const rows = this.queryAll(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  private run(sql: string, params: any[] = []): void {
    this.getDb().run(sql, params);
  }

  // ---- Schema ----

  private createTables(): void {
    const db = this.getDb();
    db.run(`CREATE TABLE IF NOT EXISTS candles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pair TEXT NOT NULL, interval TEXT NOT NULL, timestamp INTEGER NOT NULL,
      open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL,
      volume REAL NOT NULL DEFAULT 0, UNIQUE(pair, interval, timestamp)
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_candles_pair_interval ON candles(pair, interval, timestamp)`);

    db.run(`CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY, pair TEXT NOT NULL, network TEXT NOT NULL, side TEXT NOT NULL,
      price REAL NOT NULL, amount REAL NOT NULL, value_usd REAL NOT NULL,
      fee REAL NOT NULL DEFAULT 0, fee_token TEXT DEFAULT '', tx_hash TEXT DEFAULT '',
      strategy TEXT NOT NULL, signal_json TEXT NOT NULL, timestamp INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', slippage REAL, gas_used REAL, gas_price REAL
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_trades_pair ON trades(pair, timestamp)`);

    db.run(`CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY, pair TEXT NOT NULL, network TEXT NOT NULL, side TEXT NOT NULL,
      entry_price REAL NOT NULL, current_price REAL NOT NULL, amount REAL NOT NULL,
      value_usd REAL NOT NULL, unrealized_pnl REAL NOT NULL DEFAULT 0,
      unrealized_pnl_percent REAL NOT NULL DEFAULT 0, stop_loss REAL NOT NULL DEFAULT 0,
      take_profit REAL NOT NULL DEFAULT 0, trailing_stop REAL NOT NULL DEFAULT 0,
      highest_price REAL NOT NULL DEFAULT 0, opened_at INTEGER NOT NULL,
      strategy TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open'
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_positions_status ON positions(status)`);

    db.run(`CREATE TABLE IF NOT EXISTS portfolio_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp INTEGER NOT NULL,
      total_value_usd REAL NOT NULL, cash_usd REAL NOT NULL, positions_value_usd REAL NOT NULL,
      daily_pnl REAL NOT NULL DEFAULT 0, daily_pnl_percent REAL NOT NULL DEFAULT 0,
      total_pnl REAL NOT NULL DEFAULT 0, total_pnl_percent REAL NOT NULL DEFAULT 0,
      max_drawdown REAL NOT NULL DEFAULT 0, win_rate REAL NOT NULL DEFAULT 0,
      total_trades INTEGER NOT NULL DEFAULT 0, sharpe_ratio REAL NOT NULL DEFAULT 0,
      positions_json TEXT NOT NULL DEFAULT '[]'
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_snapshots_time ON portfolio_snapshots(timestamp)`);

    db.run(`CREATE TABLE IF NOT EXISTS signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, pair TEXT NOT NULL, strategy TEXT NOT NULL,
      signal TEXT NOT NULL, strength REAL NOT NULL, price REAL NOT NULL,
      reason TEXT NOT NULL, timestamp INTEGER NOT NULL, metadata_json TEXT DEFAULT '{}'
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_signals_pair ON signals(pair, timestamp)`);

    db.run(`CREATE TABLE IF NOT EXISTS daily_stats (
      date TEXT PRIMARY KEY, total_value_usd REAL NOT NULL, pnl REAL NOT NULL DEFAULT 0,
      pnl_percent REAL NOT NULL DEFAULT 0, trades_count INTEGER NOT NULL DEFAULT 0,
      winning_trades INTEGER NOT NULL DEFAULT 0, losing_trades INTEGER NOT NULL DEFAULT 0,
      volume_usd REAL NOT NULL DEFAULT 0, max_drawdown REAL NOT NULL DEFAULT 0,
      fees_usd REAL NOT NULL DEFAULT 0
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS grid_orders (
      id TEXT PRIMARY KEY, pair TEXT NOT NULL, price REAL NOT NULL, side TEXT NOT NULL,
      amount REAL NOT NULL, filled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, filled_at INTEGER
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS risk_state (
      key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, pair TEXT NOT NULL, exchange TEXT NOT NULL, side TEXT NOT NULL,
      type TEXT NOT NULL, status TEXT NOT NULL, price REAL, amount REAL NOT NULL,
      filled_amount REAL DEFAULT 0, filled_price REAL, fee REAL DEFAULT 0,
      fee_asset TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      external_id TEXT, tx_hash TEXT, metadata_json TEXT
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_orders_pair ON orders(pair)`);
  }

  // ---- Candles ----

  insertCandle(pair: string, interval: string, candle: Candle): void {
    this.run(
      `INSERT OR REPLACE INTO candles (pair, interval, timestamp, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [pair, interval, candle.timestamp, candle.open, candle.high, candle.low, candle.close, candle.volume]
    );
  }

  insertCandles(pair: string, interval: string, candles: Candle[]): void {
    for (const c of candles) this.insertCandle(pair, interval, c);
  }

  getCandles(pair: string, interval: string, limit = 500, before?: number): Candle[] {
    let sql = 'SELECT timestamp, open, high, low, close, volume FROM candles WHERE pair = ? AND interval = ?';
    const params: any[] = [pair, interval];
    if (before) { sql += ' AND timestamp < ?'; params.push(before); }
    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);
    return this.queryAll(sql, params).reverse().map(r => ({
      timestamp: r.timestamp, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume,
    }));
  }

  getLatestCandle(pair: string, interval: string): Candle | null {
    const row = this.queryOne(
      'SELECT timestamp, open, high, low, close, volume FROM candles WHERE pair = ? AND interval = ? ORDER BY timestamp DESC LIMIT 1',
      [pair, interval]
    );
    return row ? { timestamp: row.timestamp, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume } : null;
  }

  cleanOldCandles(pair: string, interval: string, maxCount: number): void {
    this.run(
      `DELETE FROM candles WHERE pair = ? AND interval = ? AND timestamp < (
        SELECT timestamp FROM candles WHERE pair = ? AND interval = ? ORDER BY timestamp DESC LIMIT 1 OFFSET ?
      )`, [pair, interval, pair, interval, maxCount]
    );
  }

  // ---- Trades ----

  insertTrade(trade: Trade): void {
    this.run(
      `INSERT OR REPLACE INTO trades (id, pair, network, side, price, amount, value_usd, fee, fee_token, tx_hash, strategy, signal_json, timestamp, status, slippage, gas_used, gas_price) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [trade.id, trade.pair, trade.network, trade.side, trade.price, trade.amount, trade.valueUSD, trade.fee, trade.feeToken, trade.txHash, trade.strategy, JSON.stringify(trade.signal), trade.timestamp, trade.status, trade.slippage ?? null, trade.gasUsed ?? null, trade.gasPrice ?? null]
    );
  }

  updateTradeStatus(id: string, status: string, txHash?: string): void {
    if (txHash) {
      this.run('UPDATE trades SET status = ?, tx_hash = ? WHERE id = ?', [status, txHash, id]);
    } else {
      this.run('UPDATE trades SET status = ? WHERE id = ?', [status, id]);
    }
  }

  getRecentTrades(limit = 100, pair?: string): Trade[] {
    let sql = 'SELECT * FROM trades';
    const params: any[] = [];
    if (pair) { sql += ' WHERE pair = ?'; params.push(pair); }
    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);
    return this.queryAll(sql, params).map(this.mapRowToTrade);
  }

  getTradesToday(): Trade[] {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    return this.queryAll('SELECT * FROM trades WHERE timestamp >= ? ORDER BY timestamp DESC', [startOfDay.getTime()]).map(this.mapRowToTrade);
  }

  private mapRowToTrade(row: any): Trade {
    return {
      id: row.id, pair: row.pair, network: row.network, side: row.side, price: row.price,
      amount: row.amount, valueUSD: row.value_usd, fee: row.fee, feeToken: row.fee_token,
      txHash: row.tx_hash, strategy: row.strategy, signal: JSON.parse(row.signal_json),
      timestamp: row.timestamp, status: row.status, slippage: row.slippage,
      gasUsed: row.gas_used, gasPrice: row.gas_price,
    };
  }

  // ---- Positions ----

  upsertPosition(pos: Position): void {
    this.run(
      `INSERT OR REPLACE INTO positions (id, pair, network, side, entry_price, current_price, amount, value_usd, unrealized_pnl, unrealized_pnl_percent, stop_loss, take_profit, trailing_stop, highest_price, opened_at, strategy, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
      [pos.id, pos.pair, pos.network, pos.side, pos.entryPrice, pos.currentPrice, pos.amount, pos.valueUSD, pos.unrealizedPnl, pos.unrealizedPnlPercent, pos.stopLoss, pos.takeProfit, pos.trailingStop, pos.highestPrice, pos.openedAt, pos.strategy]
    );
  }

  closePosition(id: string): void {
    this.run('UPDATE positions SET status = ? WHERE id = ?', ['closed', id]);
  }

  getOpenPositions(): Position[] {
    return this.queryAll('SELECT * FROM positions WHERE status = ? ORDER BY opened_at DESC', ['open']).map(this.mapRowToPosition);
  }

  getPositionByPair(pair: string): Position | null {
    const row = this.queryOne('SELECT * FROM positions WHERE pair = ? AND status = ? LIMIT 1', [pair, 'open']);
    return row ? this.mapRowToPosition(row) : null;
  }

  private mapRowToPosition(row: any): Position {
    return {
      id: row.id, pair: row.pair, network: row.network, side: row.side,
      entryPrice: row.entry_price, currentPrice: row.current_price, amount: row.amount,
      valueUSD: row.value_usd, unrealizedPnl: row.unrealized_pnl,
      unrealizedPnlPercent: row.unrealized_pnl_percent, stopLoss: row.stop_loss,
      takeProfit: row.take_profit, trailingStop: row.trailing_stop,
      highestPrice: row.highest_price, openedAt: row.opened_at, strategy: row.strategy,
    };
  }

  // ---- Snapshots ----

  insertSnapshot(snap: PortfolioSnapshot): void {
    this.run(
      `INSERT INTO portfolio_snapshots (timestamp, total_value_usd, cash_usd, positions_value_usd, daily_pnl, daily_pnl_percent, total_pnl, total_pnl_percent, max_drawdown, win_rate, total_trades, sharpe_ratio, positions_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [snap.timestamp, snap.totalValueUSD, snap.cashUSD, snap.positionsValueUSD, snap.dailyPnl, snap.dailyPnlPercent, snap.totalPnl, snap.totalPnlPercent, snap.maxDrawdown, snap.winRate, snap.totalTrades, snap.sharpeRatio, JSON.stringify(snap.positions)]
    );
  }

  getLatestSnapshot(): PortfolioSnapshot | null {
    const row = this.queryOne('SELECT * FROM portfolio_snapshots ORDER BY timestamp DESC LIMIT 1');
    return row ? this.mapRowToSnapshot(row) : null;
  }

  getSnapshots(limit = 1000): PortfolioSnapshot[] {
    return this.queryAll('SELECT * FROM portfolio_snapshots ORDER BY timestamp DESC LIMIT ?', [limit]).reverse().map(this.mapRowToSnapshot);
  }

  private mapRowToSnapshot(row: any): PortfolioSnapshot {
    return {
      timestamp: row.timestamp, totalValueUSD: row.total_value_usd, cashUSD: row.cash_usd,
      positionsValueUSD: row.positions_value_usd, dailyPnl: row.daily_pnl,
      dailyPnlPercent: row.daily_pnl_percent, totalPnl: row.total_pnl,
      totalPnlPercent: row.total_pnl_percent, maxDrawdown: row.max_drawdown,
      winRate: row.win_rate, totalTrades: row.total_trades, sharpeRatio: row.sharpe_ratio,
      positions: JSON.parse(row.positions_json),
    };
  }

  // ---- Signals ----

  insertSignal(signal: SignalRecord): void {
    this.run(
      `INSERT INTO signals (pair, strategy, signal, strength, price, reason, timestamp, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [signal.pair, signal.strategy, signal.signal, signal.strength, signal.price, signal.reason, signal.timestamp, JSON.stringify(signal.metadata || {})]
    );
  }

  getRecentSignals(limit = 100, pair?: string): SignalRecord[] {
    let sql = 'SELECT * FROM signals';
    const params: any[] = [];
    if (pair) { sql += ' WHERE pair = ?'; params.push(pair); }
    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);
    return this.queryAll(sql, params).map(r => ({
      pair: r.pair, strategy: r.strategy, signal: r.signal, strength: r.strength,
      price: r.price, reason: r.reason, timestamp: r.timestamp, metadata: JSON.parse(r.metadata_json || '{}'),
    }));
  }

  // ---- Daily Stats ----

  upsertDailyStats(stats: DailyStats): void {
    this.run(
      `INSERT OR REPLACE INTO daily_stats (date, total_value_usd, pnl, pnl_percent, trades_count, winning_trades, losing_trades, volume_usd, max_drawdown, fees_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [stats.date, stats.totalValueUSD, stats.pnl, stats.pnlPercent, stats.tradesCount, stats.winningTrades, stats.losingTrades, stats.volumeUSD, stats.maxDrawdown, stats.feesUSD]
    );
  }

  getDailyStats(days = 30): DailyStats[] {
    return this.queryAll('SELECT * FROM daily_stats ORDER BY date DESC LIMIT ?', [days]).reverse().map(r => ({
      date: r.date, totalValueUSD: r.total_value_usd, pnl: r.pnl, pnlPercent: r.pnl_percent,
      tradesCount: r.trades_count, winningTrades: r.winning_trades, losingTrades: r.losing_trades,
      volumeUSD: r.volume_usd, maxDrawdown: r.max_drawdown, feesUSD: r.fees_usd,
    }));
  }

  // ---- Grid Orders ----

  insertGridOrder(order: GridOrder): void {
    this.run(
      `INSERT OR REPLACE INTO grid_orders (id, pair, price, side, amount, filled, created_at, filled_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [order.id, order.pair, order.price, order.side, order.amount, order.filled ? 1 : 0, order.createdAt, order.filledAt ?? null]
    );
  }

  getGridOrders(pair: string): GridOrder[] {
    return this.queryAll('SELECT * FROM grid_orders WHERE pair = ? ORDER BY price ASC', [pair]).map(r => ({
      id: r.id, pair: r.pair, price: r.price, side: r.side, amount: r.amount,
      filled: r.filled === 1, createdAt: r.created_at, filledAt: r.filled_at ?? undefined,
    }));
  }

  updateGridOrder(id: string, updates: Partial<Pick<GridOrder, 'filled' | 'filledAt'>>): void {
    const sets: string[] = [];
    const params: any[] = [];
    if (updates.filled !== undefined) { sets.push('filled = ?'); params.push(updates.filled ? 1 : 0); }
    if (updates.filledAt !== undefined) { sets.push('filled_at = ?'); params.push(updates.filledAt); }
    if (sets.length === 0) return;
    params.push(id);
    this.run(`UPDATE grid_orders SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  deleteGridOrders(pair: string): void {
    this.run('DELETE FROM grid_orders WHERE pair = ?', [pair]);
  }

  // ---- Risk State ----

  saveRiskState(state: RiskState): void {
    this.run(
      `INSERT OR REPLACE INTO risk_state (key, value_json, updated_at) VALUES (?, ?, ?)`,
      ['risk_state', JSON.stringify(state), Date.now()]
    );
  }

  loadRiskState(): RiskState | null {
    const row = this.queryOne('SELECT value_json FROM risk_state WHERE key = ?', ['risk_state']);
    if (!row) return null;
    try {
      return JSON.parse(row.value_json);
    } catch {
      return null;
    }
  }

  // ---- Orders (v3 — unified exchange orders) ----

  insertOrder(order: ExchangeOrder): void {
    this.run(
      `INSERT OR REPLACE INTO orders (id, pair, exchange, side, type, status, price, amount, filled_amount, filled_price, fee, fee_asset, created_at, updated_at, external_id, tx_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [order.id, order.pair, order.exchange, order.side, order.type, order.status, order.price, order.amount, order.filledAmount, order.filledPrice, order.fee, order.feeAsset, order.createdAt, order.updatedAt, order.externalId ?? null, order.txHash ?? null]
    );
  }

  updateOrder(id: string, updates: Partial<ExchangeOrder>): void {
    const sets: string[] = [];
    const params: any[] = [];
    const fieldMap: Record<string, string> = {
      status: 'status', price: 'price', amount: 'amount',
      filledAmount: 'filled_amount', filledPrice: 'filled_price',
      fee: 'fee', feeAsset: 'fee_asset', updatedAt: 'updated_at',
      externalId: 'external_id', txHash: 'tx_hash',
    };
    for (const [key, col] of Object.entries(fieldMap)) {
      if ((updates as any)[key] !== undefined) {
        sets.push(`${col} = ?`);
        params.push((updates as any)[key]);
      }
    }
    if (sets.length === 0) return;
    params.push(id);
    this.run(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  getOrder(id: string): ExchangeOrder | null {
    const row = this.queryOne('SELECT * FROM orders WHERE id = ?', [id]);
    return row ? this.mapRowToOrder(row) : null;
  }

  getOrdersByStatus(statuses: string[]): ExchangeOrder[] {
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => '?').join(', ');
    return this.queryAll(
      `SELECT * FROM orders WHERE status IN (${placeholders}) ORDER BY created_at DESC`,
      statuses
    ).map(this.mapRowToOrder);
  }

  private mapRowToOrder(row: any): ExchangeOrder {
    return {
      id: row.id,
      exchange: row.exchange,
      pair: row.pair,
      side: row.side,
      type: row.type,
      status: row.status,
      price: row.price ?? 0,
      amount: row.amount,
      filledAmount: row.filled_amount ?? 0,
      filledPrice: row.filled_price ?? 0,
      fee: row.fee ?? 0,
      feeAsset: row.fee_asset ?? '',
      externalId: row.external_id ?? undefined,
      txHash: row.tx_hash ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
