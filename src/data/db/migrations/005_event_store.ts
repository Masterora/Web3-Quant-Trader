import type { Migration } from '../migration-runner';

export const migration005: Migration = {
  version: 5,
  name: 'add_event_store',
  up(db) {
    db.run(`CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      trace_id TEXT,
      timestamp INTEGER NOT NULL,
      sequence INTEGER NOT NULL UNIQUE
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_events_type ON events(type)');
    db.run('CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp)');
    db.run('CREATE INDEX IF NOT EXISTS idx_events_trace_id ON events(trace_id)');
    db.run('CREATE INDEX IF NOT EXISTS idx_events_sequence ON events(sequence)');
  },
};
