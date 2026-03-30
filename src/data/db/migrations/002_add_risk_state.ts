import type { Migration } from '../migration-runner';

export const migration002: Migration = {
  version: 2,
  name: 'add_risk_state',
  up(db) {
    db.run(`CREATE TABLE IF NOT EXISTS risk_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
  },
};
