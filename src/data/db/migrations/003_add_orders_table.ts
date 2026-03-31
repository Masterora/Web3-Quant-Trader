import type { Migration } from '../migration-runner';

export const migration003: Migration = {
  version: 3,
  name: 'add_orders_table',
  up(db) {
    db.run(`CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      pair TEXT NOT NULL,
      exchange TEXT NOT NULL,
      side TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      price REAL,
      amount REAL NOT NULL,
      filled_amount REAL DEFAULT 0,
      filled_price REAL,
      fee REAL DEFAULT 0,
      fee_asset TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      external_id TEXT,
      tx_hash TEXT,
      metadata_json TEXT
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_orders_pair ON orders(pair)`);
  },
};
