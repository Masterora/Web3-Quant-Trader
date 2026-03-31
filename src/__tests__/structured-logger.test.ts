import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { redactSensitive, StructuredLogger, createStructuredLogger } from '../utils/structured-logger';
import type { LogEntry } from '../utils/structured-logger';

describe('redactSensitive', () => {
  it('replaces apiKey values with ***REDACTED***', () => {
    const obj = { apiKey: 'my-secret-key', name: 'test' };
    const result = redactSensitive(obj);
    expect(result.apiKey).toBe('***REDACTED***');
    expect(result.name).toBe('test');
  });

  it('replaces secret, privateKey, password, token, passphrase values', () => {
    const obj = {
      secret: 'abc123',
      privateKey: '0xdeadbeef',
      password: 'hunter2',
      token: 'tok_123',
      passphrase: 'pass-phrase',
      normal: 'visible',
    };
    const result = redactSensitive(obj);
    expect(result.secret).toBe('***REDACTED***');
    expect(result.privateKey).toBe('***REDACTED***');
    expect(result.password).toBe('***REDACTED***');
    expect(result.token).toBe('***REDACTED***');
    expect(result.passphrase).toBe('***REDACTED***');
    expect(result.normal).toBe('visible');
  });

  it('replaces apiSecret (case-insensitive) values', () => {
    const obj = { apiSecret: 'secret-value', ApiKey: 'key-value' };
    const result = redactSensitive(obj);
    expect(result.apiSecret).toBe('***REDACTED***');
    expect(result.ApiKey).toBe('***REDACTED***');
  });

  it('handles nested objects', () => {
    const obj = {
      exchange: {
        apiKey: 'nested-key',
        apiSecret: 'nested-secret',
        name: 'binance',
      },
      level: 'info',
    };
    const result = redactSensitive(obj);
    expect(result.exchange.apiKey).toBe('***REDACTED***');
    expect(result.exchange.apiSecret).toBe('***REDACTED***');
    expect(result.exchange.name).toBe('binance');
    expect(result.level).toBe('info');
  });

  it('handles deeply nested objects', () => {
    const obj = {
      config: {
        credentials: {
          token: 'deep-token',
        },
      },
    };
    const result = redactSensitive(obj);
    expect(result.config.credentials.token).toBe('***REDACTED***');
  });

  it('handles arrays', () => {
    const obj = {
      exchanges: [
        { name: 'binance', apiKey: 'key1' },
        { name: 'okx', apiKey: 'key2', passphrase: 'pp' },
      ],
    };
    const result = redactSensitive(obj);
    expect(result.exchanges[0].apiKey).toBe('***REDACTED***');
    expect(result.exchanges[0].name).toBe('binance');
    expect(result.exchanges[1].apiKey).toBe('***REDACTED***');
    expect(result.exchanges[1].passphrase).toBe('***REDACTED***');
    expect(result.exchanges[1].name).toBe('okx');
  });

  it('handles arrays of primitives', () => {
    const arr = [1, 'hello', true];
    const result = redactSensitive(arr);
    expect(result).toEqual([1, 'hello', true]);
  });

  it('returns null and undefined as-is', () => {
    expect(redactSensitive(null)).toBeNull();
    expect(redactSensitive(undefined)).toBeUndefined();
  });

  it('returns primitive types as-is', () => {
    expect(redactSensitive(42)).toBe(42);
    expect(redactSensitive('hello')).toBe('hello');
    expect(redactSensitive(true)).toBe(true);
  });

  it('does not mutate the original object', () => {
    const original = { apiKey: 'secret', name: 'test' };
    redactSensitive(original);
    expect(original.apiKey).toBe('secret');
  });
});

describe('StructuredLogger', () => {
  let consoleSpy: {
    log: ReturnType<typeof vi.spyOn>;
    error: ReturnType<typeof vi.spyOn>;
    warn: ReturnType<typeof vi.spyOn>;
    debug: ReturnType<typeof vi.spyOn>;
  };

  beforeEach(() => {
    consoleSpy = {
      log: vi.spyOn(console, 'log').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
    };
  });

  afterEach(() => {
    consoleSpy.log.mockRestore();
    consoleSpy.error.mockRestore();
    consoleSpy.warn.mockRestore();
    consoleSpy.debug.mockRestore();
  });

  it('withContext creates a child logger with module and traceId', () => {
    const parent = new StructuredLogger();
    const child = parent.withContext('exchange', 'trace-123');

    child.info('test message');

    expect(consoleSpy.log).toHaveBeenCalledOnce();
    const entry: LogEntry = JSON.parse(consoleSpy.log.mock.calls[0][0] as string);
    expect(entry.module).toBe('exchange');
    expect(entry.traceId).toBe('trace-123');
    expect(entry.message).toBe('test message');
  });

  it('withContext inherits traceId from parent when not provided', () => {
    const parent = new StructuredLogger('root', 'parent-trace');
    const child = parent.withContext('child-module');

    child.info('inherited trace');

    const entry: LogEntry = JSON.parse(consoleSpy.log.mock.calls[0][0] as string);
    expect(entry.module).toBe('child-module');
    expect(entry.traceId).toBe('parent-trace');
  });

  it('log entries have correct format with all fields', () => {
    const logger = new StructuredLogger('test-module', 'trace-456');
    logger.info('test message', { key: 'value' });

    const entry: LogEntry = JSON.parse(consoleSpy.log.mock.calls[0][0] as string);
    expect(entry.timestamp).toBeDefined();
    expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
    expect(entry.level).toBe('info');
    expect(entry.message).toBe('test message');
    expect(entry.module).toBe('test-module');
    expect(entry.traceId).toBe('trace-456');
    expect(entry.metadata).toEqual({ key: 'value' });
  });

  it('info() logs to console.log', () => {
    const logger = new StructuredLogger('mod');
    logger.info('info message');
    expect(consoleSpy.log).toHaveBeenCalledOnce();
    const entry: LogEntry = JSON.parse(consoleSpy.log.mock.calls[0][0] as string);
    expect(entry.level).toBe('info');
  });

  it('error() logs to console.error', () => {
    const logger = new StructuredLogger('mod');
    logger.error('error message');
    expect(consoleSpy.error).toHaveBeenCalledOnce();
    const entry: LogEntry = JSON.parse(consoleSpy.error.mock.calls[0][0] as string);
    expect(entry.level).toBe('error');
  });

  it('warn() logs to console.warn', () => {
    const logger = new StructuredLogger('mod');
    logger.warn('warn message');
    expect(consoleSpy.warn).toHaveBeenCalledOnce();
    const entry: LogEntry = JSON.parse(consoleSpy.warn.mock.calls[0][0] as string);
    expect(entry.level).toBe('warn');
  });

  it('debug() logs to console.debug', () => {
    const logger = new StructuredLogger('mod');
    logger.debug('debug message');
    expect(consoleSpy.debug).toHaveBeenCalledOnce();
    const entry: LogEntry = JSON.parse(consoleSpy.debug.mock.calls[0][0] as string);
    expect(entry.level).toBe('debug');
  });

  it('redacts sensitive fields in metadata', () => {
    const logger = new StructuredLogger('mod');
    logger.info('connecting', { exchange: 'binance', apiKey: 'my-key', apiSecret: 'my-secret' });

    const entry: LogEntry = JSON.parse(consoleSpy.log.mock.calls[0][0] as string);
    expect(entry.metadata!.apiKey).toBe('***REDACTED***');
    expect(entry.metadata!.apiSecret).toBe('***REDACTED***');
    expect(entry.metadata!.exchange).toBe('binance');
  });

  it('omits optional fields when not set', () => {
    const logger = new StructuredLogger();
    logger.info('simple message');

    const entry: LogEntry = JSON.parse(consoleSpy.log.mock.calls[0][0] as string);
    expect(entry.module).toBeUndefined();
    expect(entry.traceId).toBeUndefined();
    expect(entry.metadata).toBeUndefined();
  });
});

describe('createStructuredLogger', () => {
  it('creates a StructuredLogger with the given module', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createStructuredLogger('my-module');
    logger.info('hello');

    const entry: LogEntry = JSON.parse(spy.mock.calls[0][0] as string);
    expect(entry.module).toBe('my-module');
    spy.mockRestore();
  });

  it('creates a StructuredLogger without module when not provided', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createStructuredLogger();
    logger.info('hello');

    const entry: LogEntry = JSON.parse(spy.mock.calls[0][0] as string);
    expect(entry.module).toBeUndefined();
    spy.mockRestore();
  });
});
