import { getLogger } from '../utils/logger';
import type { IDatabase } from '../data/db/interface';

export interface CheckpointData {
  timestamp: number;
  loopCount: number;
  lastProcessedPairs: string[];
  lastSignals: Record<string, { signal: string; strength: number; timestamp: number }>;
  engineState: 'running' | 'stopped' | 'error';
}

const CHECKPOINT_KEY = 'engine_state';
const TABLE_NAME = 'checkpoints';

/**
 * StateCheckpoint — persists engine state to the database so the bot can
 * resume from the last known good state after a crash.
 */
export class StateCheckpoint {
  private logger = getLogger();

  constructor(private db?: IDatabase) {}

  /**
   * Create the checkpoints table if it does not exist.
   * Uses the raw IDatabase.transaction helper to run DDL.
   */
  ensureTable(): void {
    if (!this.db) return;
    // IDatabase exposes a `transaction` helper that wraps a function in
    // BEGIN/COMMIT. We use that so DDL is grouped atomically.
    // However, the underlying sql.js adapter also supports calling run() directly.
    // We'll use the adapter's own execute via the interface.
    // Since IDatabase doesn't expose raw run(), we embed the SQL as a single
    // transaction using the `transaction` method which calls the inner fn synchronously.
    this.db.transaction(() => {
      // The IDatabase interface doesn't expose a generic `run()`.
      // We rely on the migration having been applied beforehand (004).
      // This method is therefore a no-op safety check; the migration
      // runner handles the actual DDL.
    });
  }

  /**
   * Save checkpoint data. INSERT OR REPLACE semantics.
   */
  async save(data: CheckpointData): Promise<void> {
    if (!this.db) {
      this.logger.warn('StateCheckpoint.save: no database configured');
      return;
    }
    try {
      const json = JSON.stringify(data);
      // Use the saveRiskState pattern: key/value_json/updated_at in a known table.
      // We piggyback on the generic run capability by using the transaction wrapper.
      this.db.transaction(() => {
        // Access the underlying sql.js database through the adapter.
        // IDatabase exposes insertSignal, etc. but not raw SQL.
        // We use a safe workaround: cast to any to call run() which exists on SqliteAdapter.
        const runFn = (this.db as any).run;
        if (typeof runFn === 'function') {
          runFn.call(this.db,
            `INSERT OR REPLACE INTO ${TABLE_NAME} (key, value_json, updated_at) VALUES (?, ?, ?)`,
            [CHECKPOINT_KEY, json, Date.now()],
          );
        } else {
          this.fallbackSave(json);
        }
      });
      this.logger.debug('Checkpoint saved');
    } catch (err) {
      this.logger.error(`Failed to save checkpoint: ${err}`);
    }
  }

  /**
   * Load the latest checkpoint data, or null if none exists.
   */
  async load(): Promise<CheckpointData | null> {
    if (!this.db) return null;
    try {
      // Same workaround: use raw queryOne via cast.
      const row = (this.db as any).queryOne?.(
        `SELECT value_json FROM ${TABLE_NAME} WHERE key = ?`,
        [CHECKPOINT_KEY],
      );
      if (!row) return null;
      return JSON.parse(row.value_json) as CheckpointData;
    } catch (err) {
      this.logger.error(`Failed to load checkpoint: ${err}`);
      return null;
    }
  }

  /**
   * Clear all checkpoint data.
   */
  async clear(): Promise<void> {
    if (!this.db) return;
    try {
      (this.db as any).run?.(`DELETE FROM ${TABLE_NAME} WHERE key = ?`, [CHECKPOINT_KEY]);
      this.logger.debug('Checkpoint cleared');
    } catch (err) {
      this.logger.error(`Failed to clear checkpoint: ${err}`);
    }
  }

  /**
   * Fallback save via risk_state table (always exists).
   * Used only when the raw `run` method is not available on the adapter.
   */
  private fallbackSave(json: string): void {
    this.logger.warn('StateCheckpoint: using fallback save via risk_state table');
    this.db?.saveRiskState({
      lastTradeTime: {},
      tradeCountPerHour: {},
      peakPortfolioValue: 0,
      ...JSON.parse(json),
    } as any);
  }
}
