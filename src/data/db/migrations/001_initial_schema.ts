import type { Migration } from '../migration-runner';

export const migration001: Migration = {
  version: 1,
  name: 'initial_schema',
  up(_db) {
    // Schema is created by SqliteAdapter.createTables() directly.
    // This migration exists as a version marker for tracking purposes.
  },
};
