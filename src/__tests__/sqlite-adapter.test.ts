import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteAdapter } from '../data/db/sqlite-adapter';
import fs from 'fs';
import path from 'path';
import os from 'os';

describe('SqliteAdapter', () => {
  let adapter: SqliteAdapter;
  let tmpDir: string;
  let dbPath: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-test-'));
    dbPath = path.join(tmpDir, 'test.db');
    adapter = new SqliteAdapter(dbPath);
    await adapter.initialize();
  });

  afterEach(() => {
    try { adapter.close(); } catch { /* already closed */ }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('commits a transaction successfully', () => {
    adapter.transaction(() => {
      adapter.insertCandle('BTC/USDT', '1h', {
        timestamp: 1000, open: 100, high: 110, low: 90, close: 105, volume: 1000,
      });
      adapter.insertCandle('BTC/USDT', '1h', {
        timestamp: 2000, open: 105, high: 115, low: 95, close: 110, volume: 500,
      });
    });

    const candles = adapter.getCandles('BTC/USDT', '1h');
    expect(candles.length).toBe(2);
    expect(candles[0].close).toBe(105);
    expect(candles[1].close).toBe(110);
  });

  it('rolls back a transaction on error', () => {
    // Insert one candle outside the transaction
    adapter.insertCandle('BTC/USDT', '1h', {
      timestamp: 1000, open: 100, high: 110, low: 90, close: 105, volume: 1000,
    });

    expect(() => {
      adapter.transaction(() => {
        adapter.insertCandle('BTC/USDT', '1h', {
          timestamp: 2000, open: 105, high: 115, low: 95, close: 110, volume: 500,
        });
        throw new Error('Intentional error');
      });
    }).toThrow('Intentional error');

    // Only the first candle (outside the transaction) should exist
    const candles = adapter.getCandles('BTC/USDT', '1h');
    expect(candles.length).toBe(1);
    expect(candles[0].timestamp).toBe(1000);
  });

  it('saveToDisk persists the database file', () => {
    adapter.insertCandle('ETH/USDT', '5m', {
      timestamp: 5000, open: 2000, high: 2100, low: 1900, close: 2050, volume: 300,
    });

    adapter.saveToDisk();

    expect(fs.existsSync(dbPath)).toBe(true);
    const stat = fs.statSync(dbPath);
    expect(stat.size).toBeGreaterThan(0);
  });

  it('saveToDisk uses atomic writes (tmp file then rename)', () => {
    adapter.insertCandle('ETH/USDT', '5m', {
      timestamp: 5000, open: 2000, high: 2100, low: 1900, close: 2050, volume: 300,
    });

    adapter.saveToDisk();

    // The tmp file should not remain after a successful save
    const tmpPath = `${dbPath}.tmp`;
    expect(fs.existsSync(tmpPath)).toBe(false);

    // The main file should exist
    expect(fs.existsSync(dbPath)).toBe(true);
  });

  it('data persists after saveToDisk and reload', async () => {
    adapter.insertCandle('BTC/USDT', '1h', {
      timestamp: 3000, open: 50, high: 60, low: 40, close: 55, volume: 200,
    });
    adapter.saveToDisk();
    adapter.close();

    // Reload from disk
    const adapter2 = new SqliteAdapter(dbPath);
    await adapter2.initialize();

    const candles = adapter2.getCandles('BTC/USDT', '1h');
    expect(candles.length).toBe(1);
    expect(candles[0].close).toBe(55);

    adapter2.close();
  });
});
