import type { Migration } from '../migration-runner';

export const migration004: Migration = {
  version: 4,
  name: 'add_checkpoints_table',
  up(db) {
    db.run(`CREATE TABLE IF NOT EXISTS checkpoints (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
  },
};
