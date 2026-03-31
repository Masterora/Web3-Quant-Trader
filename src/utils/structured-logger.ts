/**
 * Structured JSON logger with sensitive data redaction.
 */

export interface LogEntry {
  timestamp: string;  // ISO 8601
  level: string;
  message: string;
  module?: string;
  traceId?: string;
  metadata?: Record<string, any>;
}

/** Pattern matching sensitive field names. */
const SENSITIVE_PATTERNS = /apiKey|apiSecret|secret|privateKey|password|token|passphrase/i;

/**
 * Deep-clone an object and replace values of keys matching SENSITIVE_PATTERNS
 * with '***REDACTED***'.
 */
export function redactSensitive(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    return obj.map(item => redactSensitive(item));
  }

  const result: Record<string, any> = {};
  for (const key of Object.keys(obj)) {
    if (SENSITIVE_PATTERNS.test(key)) {
      result[key] = '***REDACTED***';
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      result[key] = redactSensitive(obj[key]);
    } else {
      result[key] = obj[key];
    }
  }
  return result;
}

export class StructuredLogger {
  constructor(
    private module?: string,
    private traceId?: string,
  ) {}

  /**
   * Returns a new StructuredLogger with the given module and optional traceId.
   */
  withContext(module: string, traceId?: string): StructuredLogger {
    return new StructuredLogger(module, traceId ?? this.traceId);
  }

  info(message: string, metadata?: Record<string, any>): void {
    this.log('info', message, metadata);
  }

  warn(message: string, metadata?: Record<string, any>): void {
    this.log('warn', message, metadata);
  }

  error(message: string, metadata?: Record<string, any>): void {
    this.log('error', message, metadata);
  }

  debug(message: string, metadata?: Record<string, any>): void {
    this.log('debug', message, metadata);
  }

  private log(level: string, message: string, metadata?: Record<string, any>): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
    };

    if (this.module) entry.module = this.module;
    if (this.traceId) entry.traceId = this.traceId;
    if (metadata) entry.metadata = redactSensitive(metadata);

    const json = JSON.stringify(entry);

    switch (level) {
      case 'error':
        console.error(json);
        break;
      case 'warn':
        console.warn(json);
        break;
      case 'debug':
        console.debug(json);
        break;
      default:
        console.log(json);
        break;
    }
  }
}

/**
 * Factory function to create a StructuredLogger for a given module.
 */
export function createStructuredLogger(module?: string): StructuredLogger {
  return new StructuredLogger(module);
}
