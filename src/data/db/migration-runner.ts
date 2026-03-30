import type { Database as SqlJsDatabase } from 'sql.js';

export interface Migration {
  version: number;
  name: string;
  up(db: SqlJsDatabase): void;
}

export class MigrationRunner {
  constructor(private db: SqlJsDatabase) {}

  run(migrations: Migration[]): void {
    this.db.run(`CREATE TABLE IF NOT EXISTS _migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    )`);

    const stmt = this.db.prepare('SELECT version FROM _migrations ORDER BY version');
    const applied = new Set<number>();
    while (stmt.step()) {
      applied.add(stmt.getAsObject().version as number);
    }
    stmt.free();

    const pending = migrations
      .filter(m => !applied.has(m.version))
      .sort((a, b) => a.version - b.version);

    for (const migration of pending) {
      migration.up(this.db);
      this.db.run(
        'INSERT INTO _migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [migration.version, migration.name, Date.now()]
      );
    }
  }
}
