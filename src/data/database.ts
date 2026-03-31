import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import path from 'path';
import fs from 'fs';
import { getLogger } from '../utils/logger';
import { Candle, Trade, Position, PortfolioSnapshot } from '../utils/types';
import type { IDatabase } from './db/interface';

// ---- v3 compatibility shim ----
let _idb: IDatabase | null = null;
export function setDatabaseInstance(db: IDatabase): void { _idb = db; }
export function getDatabaseInstance(): IDatabase | null { return _idb; }

let _db: SqlJsDatabase | null = null;
let _dbPath: string = '';
let _saveTimer: NodeJS.Timeout | null = null;

export async function initDatabase(dbPath?: string): Promise<SqlJsDatabase> {
  if (_db) return _db;

  const SQL = await initSqlJs();
  _dbPath = dbPath || path.join(process.cwd(), 'data', 'trader.db');
  const dir = path.dirname(_dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Load existing DB or create new
  if (fs.existsSync(_dbPath)) {
    const buffer = fs.readFileSync(_dbPath);
    _db = new SQL.Database(buffer);
  } else {
    _db = new SQL.Database();
  }

  createTables(_db);

  // Auto-save every 30 seconds
  _saveTimer = setInterval(() => saveDatabase(), 30000);

  getLogger().info(`Database initialized at ${_dbPath}`);
  return _db;
}

export function getDatabase(): SqlJsDatabase {
  if (!_db) throw new Error('Database not initialized. Call initDatabase() first.');
  return _db;
}

function saveDatabase(): void {
  if (!_db || !_dbPath) return;
  try {
    const data = _db.export();
    const buffer = Buffer.from(data);
    // Use async write to avoid blocking the event loop
    fs.writeFile(_dbPath, buffer, (err) => {
      if (err) getLogger().error(`DB save failed: ${err}`);
    });
  } catch (err) {
    getLogger().error(`DB export failed: ${err}`);
  }
}

function createTables(db: SqlJsDatabase): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS candles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pair TEXT NOT NULL,
      interval TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL DEFAULT 0,
      UNIQUE(pair, interval, timestamp)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_candles_pair_interval ON candles(pair, interval, timestamp)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      pair TEXT NOT NULL,
      network TEXT NOT NULL,
      side TEXT NOT NULL,
      price REAL NOT NULL,
      amount REAL NOT NULL,
      value_usd REAL NOT NULL,
      fee REAL NOT NULL DEFAULT 0,
      fee_token TEXT DEFAULT '',
      tx_hash TEXT DEFAULT '',
      strategy TEXT NOT NULL,
      signal_json TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      slippage REAL,
      gas_used REAL,
      gas_price REAL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_trades_pair ON trades(pair, timestamp)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY,
      pair TEXT NOT NULL,
      network TEXT NOT NULL,
      side TEXT NOT NULL,
      entry_price REAL NOT NULL,
      current_price REAL NOT NULL,
      amount REAL NOT NULL,
      value_usd REAL NOT NULL,
      unrealized_pnl REAL NOT NULL DEFAULT 0,
      unrealized_pnl_percent REAL NOT NULL DEFAULT 0,
      stop_loss REAL NOT NULL DEFAULT 0,
      take_profit REAL NOT NULL DEFAULT 0,
      trailing_stop REAL NOT NULL DEFAULT 0,
      highest_price REAL NOT NULL DEFAULT 0,
      opened_at INTEGER NOT NULL,
      strategy TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_positions_status ON positions(status)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS portfolio_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      total_value_usd REAL NOT NULL,
      cash_usd REAL NOT NULL,
      positions_value_usd REAL NOT NULL,
      daily_pnl REAL NOT NULL DEFAULT 0,
      daily_pnl_percent REAL NOT NULL DEFAULT 0,
      total_pnl REAL NOT NULL DEFAULT 0,
      total_pnl_percent REAL NOT NULL DEFAULT 0,
      max_drawdown REAL NOT NULL DEFAULT 0,
      win_rate REAL NOT NULL DEFAULT 0,
      total_trades INTEGER NOT NULL DEFAULT 0,
      sharpe_ratio REAL NOT NULL DEFAULT 0,
      positions_json TEXT NOT NULL DEFAULT '[]'
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_snapshots_time ON portfolio_snapshots(timestamp)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pair TEXT NOT NULL,
      strategy TEXT NOT NULL,
      signal TEXT NOT NULL,
      strength REAL NOT NULL,
      price REAL NOT NULL,
      reason TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      metadata_json TEXT DEFAULT '{}'
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_signals_pair ON signals(pair, timestamp)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS daily_stats (
      date TEXT PRIMARY KEY,
      total_value_usd REAL NOT NULL,
      pnl REAL NOT NULL DEFAULT 0,
      pnl_percent REAL NOT NULL DEFAULT 0,
      trades_count INTEGER NOT NULL DEFAULT 0,
      winning_trades INTEGER NOT NULL DEFAULT 0,
      losing_trades INTEGER NOT NULL DEFAULT 0,
      volume_usd REAL NOT NULL DEFAULT 0,
      max_drawdown REAL NOT NULL DEFAULT 0,
      fees_usd REAL NOT NULL DEFAULT 0
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS grid_orders (
      id TEXT PRIMARY KEY,
      pair TEXT NOT NULL,
      price REAL NOT NULL,
      side TEXT NOT NULL,
      amount REAL NOT NULL,
      filled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      filled_at INTEGER
    )
  `);
}

// ---- Helper: run query and return rows ----
function queryAll(sql: string, params: any[] = []): any[] {
  const db = getDatabase();
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results: any[] = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function queryOne(sql: string, params: any[] = []): any | null {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function runSql(sql: string, params: any[] = []): void {
  const db = getDatabase();
  db.run(sql, params);
}

// ---- Candle Operations ----

export function insertCandle(pair: string, interval: string, candle: Candle): void {
  if (_idb) { _idb.insertCandle(pair, interval, candle); return; }
  runSql(
    `INSERT OR REPLACE INTO candles (pair, interval, timestamp, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [pair, interval, candle.timestamp, candle.open, candle.high, candle.low, candle.close, candle.volume]
  );
}

export function insertCandles(pair: string, interval: string, candles: Candle[]): void {
  if (_idb) { _idb.insertCandles(pair, interval, candles); return; }
  for (const c of candles) {
    insertCandle(pair, interval, c);
  }
}

export function getCandles(pair: string, interval: string, limit: number = 500, before?: number): Candle[] {
  if (_idb) { return _idb.getCandles(pair, interval, limit, before); }
  let sql = 'SELECT timestamp, open, high, low, close, volume FROM candles WHERE pair = ? AND interval = ?';
  const params: any[] = [pair, interval];

  if (before) {
    sql += ' AND timestamp < ?';
    params.push(before);
  }

  sql += ' ORDER BY timestamp DESC LIMIT ?';
  params.push(limit);

  const rows = queryAll(sql, params);
  return rows.reverse().map(r => ({
    timestamp: r.timestamp,
    open: r.open,
    high: r.high,
    low: r.low,
    close: r.close,
    volume: r.volume,
  }));
}

export function getLatestCandle(pair: string, interval: string): Candle | null {
  if (_idb) { return _idb.getLatestCandle(pair, interval); }
  const row = queryOne(
    'SELECT timestamp, open, high, low, close, volume FROM candles WHERE pair = ? AND interval = ? ORDER BY timestamp DESC LIMIT 1',
    [pair, interval]
  );
  return row ? { timestamp: row.timestamp, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume } : null;
}

// ---- Trade Operations ----

export function insertTrade(trade: Trade): void {
  if (_idb) { _idb.insertTrade(trade); return; }
  runSql(
    `INSERT OR REPLACE INTO trades (id, pair, network, side, price, amount, value_usd, fee, fee_token, tx_hash, strategy, signal_json, timestamp, status, slippage, gas_used, gas_price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [trade.id, trade.pair, trade.network, trade.side, trade.price, trade.amount,
     trade.valueUSD, trade.fee, trade.feeToken, trade.txHash, trade.strategy,
     JSON.stringify(trade.signal), trade.timestamp, trade.status,
     trade.slippage ?? null, trade.gasUsed ?? null, trade.gasPrice ?? null]
  );
}

export function updateTradeStatus(id: string, status: string, txHash?: string): void {
  if (_idb) { _idb.updateTradeStatus(id, status, txHash); return; }
  if (txHash) {
    runSql('UPDATE trades SET status = ?, tx_hash = ? WHERE id = ?', [status, txHash, id]);
  } else {
    runSql('UPDATE trades SET status = ? WHERE id = ?', [status, id]);
  }
}

export function getRecentTrades(limit: number = 100, pair?: string): Trade[] {
  if (_idb) { return _idb.getRecentTrades(limit, pair); }
  let sql = 'SELECT * FROM trades';
  const params: any[] = [];
  if (pair) {
    sql += ' WHERE pair = ?';
    params.push(pair);
  }
  sql += ' ORDER BY timestamp DESC LIMIT ?';
  params.push(limit);

  return queryAll(sql, params).map(mapRowToTrade);
}

export function getTradesToday(): Trade[] {
  if (_idb) { return _idb.getTradesToday(); }
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  return queryAll('SELECT * FROM trades WHERE timestamp >= ? ORDER BY timestamp DESC', [startOfDay.getTime()]).map(mapRowToTrade);
}

function mapRowToTrade(row: any): Trade {
  return {
    id: row.id,
    pair: row.pair,
    network: row.network,
    side: row.side,
    price: row.price,
    amount: row.amount,
    valueUSD: row.value_usd,
    fee: row.fee,
    feeToken: row.fee_token,
    txHash: row.tx_hash,
    strategy: row.strategy,
    signal: JSON.parse(row.signal_json),
    timestamp: row.timestamp,
    status: row.status,
    slippage: row.slippage,
    gasUsed: row.gas_used,
    gasPrice: row.gas_price,
  };
}

// ---- Position Operations ----

export function upsertPosition(pos: Position): void {
  if (_idb) { _idb.upsertPosition(pos); return; }
  runSql(
    `INSERT OR REPLACE INTO positions (id, pair, network, side, entry_price, current_price, amount, value_usd,
      unrealized_pnl, unrealized_pnl_percent, stop_loss, take_profit, trailing_stop, highest_price, opened_at, strategy, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
    [pos.id, pos.pair, pos.network, pos.side, pos.entryPrice, pos.currentPrice,
     pos.amount, pos.valueUSD, pos.unrealizedPnl, pos.unrealizedPnlPercent,
     pos.stopLoss, pos.takeProfit, pos.trailingStop, pos.highestPrice,
     pos.openedAt, pos.strategy]
  );
}

export function closePosition(id: string): void {
  if (_idb) { _idb.closePosition(id); return; }
  runSql('UPDATE positions SET status = ? WHERE id = ?', ['closed', id]);
}

export function getOpenPositions(): Position[] {
  if (_idb) { return _idb.getOpenPositions(); }
  return queryAll('SELECT * FROM positions WHERE status = ? ORDER BY opened_at DESC', ['open']).map(mapRowToPosition);
}

export function getPositionByPair(pair: string): Position | null {
  if (_idb) { return _idb.getPositionByPair(pair); }
  const row = queryOne('SELECT * FROM positions WHERE pair = ? AND status = ? LIMIT 1', [pair, 'open']);
  return row ? mapRowToPosition(row) : null;
}

function mapRowToPosition(row: any): Position {
  return {
    id: row.id,
    pair: row.pair,
    network: row.network,
    side: row.side,
    entryPrice: row.entry_price,
    currentPrice: row.current_price,
    amount: row.amount,
    valueUSD: row.value_usd,
    unrealizedPnl: row.unrealized_pnl,
    unrealizedPnlPercent: row.unrealized_pnl_percent,
    stopLoss: row.stop_loss,
    takeProfit: row.take_profit,
    trailingStop: row.trailing_stop,
    highestPrice: row.highest_price,
    openedAt: row.opened_at,
    strategy: row.strategy,
  };
}

// ---- Snapshot Operations ----

export function insertSnapshot(snap: PortfolioSnapshot): void {
  if (_idb) { _idb.insertSnapshot(snap); return; }
  runSql(
    `INSERT INTO portfolio_snapshots (timestamp, total_value_usd, cash_usd, positions_value_usd,
      daily_pnl, daily_pnl_percent, total_pnl, total_pnl_percent, max_drawdown,
      win_rate, total_trades, sharpe_ratio, positions_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [snap.timestamp, snap.totalValueUSD, snap.cashUSD, snap.positionsValueUSD,
     snap.dailyPnl, snap.dailyPnlPercent, snap.totalPnl, snap.totalPnlPercent,
     snap.maxDrawdown, snap.winRate, snap.totalTrades, snap.sharpeRatio,
     JSON.stringify(snap.positions)]
  );
}

export function getLatestSnapshot(): PortfolioSnapshot | null {
  if (_idb) { return _idb.getLatestSnapshot(); }
  const row = queryOne('SELECT * FROM portfolio_snapshots ORDER BY timestamp DESC LIMIT 1');
  if (!row) return null;
  return {
    timestamp: row.timestamp,
    totalValueUSD: row.total_value_usd,
    cashUSD: row.cash_usd,
    positionsValueUSD: row.positions_value_usd,
    dailyPnl: row.daily_pnl,
    dailyPnlPercent: row.daily_pnl_percent,
    totalPnl: row.total_pnl,
    totalPnlPercent: row.total_pnl_percent,
    maxDrawdown: row.max_drawdown,
    winRate: row.win_rate,
    totalTrades: row.total_trades,
    sharpeRatio: row.sharpe_ratio,
    positions: JSON.parse(row.positions_json),
  };
}

export function getSnapshots(limit: number = 1000): PortfolioSnapshot[] {
  if (_idb) { return _idb.getSnapshots(limit); }
  return queryAll('SELECT * FROM portfolio_snapshots ORDER BY timestamp DESC LIMIT ?', [limit]).reverse().map((row: any) => ({
    timestamp: row.timestamp,
    totalValueUSD: row.total_value_usd,
    cashUSD: row.cash_usd,
    positionsValueUSD: row.positions_value_usd,
    dailyPnl: row.daily_pnl,
    dailyPnlPercent: row.daily_pnl_percent,
    totalPnl: row.total_pnl,
    totalPnlPercent: row.total_pnl_percent,
    maxDrawdown: row.max_drawdown,
    winRate: row.win_rate,
    totalTrades: row.total_trades,
    sharpeRatio: row.sharpe_ratio,
    positions: JSON.parse(row.positions_json),
  }));
}

// ---- Signal Operations ----

export function insertSignal(signal: { pair: string; strategy: string; signal: string; strength: number; price: number; reason: string; timestamp: number; metadata?: any }): void {
  if (_idb) { _idb.insertSignal(signal); return; }
  runSql(
    `INSERT INTO signals (pair, strategy, signal, strength, price, reason, timestamp, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [signal.pair, signal.strategy, signal.signal, signal.strength, signal.price, signal.reason, signal.timestamp, JSON.stringify(signal.metadata || {})]
  );
}

export function getRecentSignals(limit: number = 100, pair?: string): any[] {
  if (_idb) { return _idb.getRecentSignals(limit, pair); }
  let sql = 'SELECT * FROM signals';
  const params: any[] = [];
  if (pair) {
    sql += ' WHERE pair = ?';
    params.push(pair);
  }
  sql += ' ORDER BY timestamp DESC LIMIT ?';
  params.push(limit);
  return queryAll(sql, params);
}

// ---- Daily Stats ----

export function upsertDailyStats(stats: {
  date: string; totalValueUSD: number; pnl: number; pnlPercent: number;
  tradesCount: number; winningTrades: number; losingTrades: number;
  volumeUSD: number; maxDrawdown: number; feesUSD: number;
}): void {
  if (_idb) { _idb.upsertDailyStats(stats); return; }
  runSql(
    `INSERT OR REPLACE INTO daily_stats (date, total_value_usd, pnl, pnl_percent, trades_count,
      winning_trades, losing_trades, volume_usd, max_drawdown, fees_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [stats.date, stats.totalValueUSD, stats.pnl, stats.pnlPercent,
     stats.tradesCount, stats.winningTrades, stats.losingTrades,
     stats.volumeUSD, stats.maxDrawdown, stats.feesUSD]
  );
}

export function getDailyStats(days: number = 30): any[] {
  if (_idb) { return _idb.getDailyStats(days); }
  return queryAll('SELECT * FROM daily_stats ORDER BY date DESC LIMIT ?', [days]).reverse();
}

// ---- Cleanup ----

export function cleanOldCandles(pair: string, interval: string, maxCount: number): void {
  if (_idb) { _idb.cleanOldCandles(pair, interval, maxCount); return; }
  runSql(
    `DELETE FROM candles WHERE pair = ? AND interval = ? AND timestamp < (
      SELECT timestamp FROM candles WHERE pair = ? AND interval = ?
      ORDER BY timestamp DESC LIMIT 1 OFFSET ?
    )`,
    [pair, interval, pair, interval, maxCount]
  );
}

export function closeDatabase(): void {
  if (_idb) {
    _idb.close();
  }
  if (_saveTimer) clearInterval(_saveTimer);
  // Sync save on shutdown to ensure all data is persisted
  if (_db && _dbPath) {
    try {
      const data = _db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(_dbPath, buffer);
    } catch (err) {
      getLogger().error(`DB final save failed: ${err}`);
    }
  }
  if (_db) {
    _db.close();
    _db = null;
  }
}
