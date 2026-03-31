import crypto from 'crypto';

export class TraceContext {
  // Generate a new random trace ID (32 hex chars = 16 bytes)
  static generateTraceId(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  // Generate a new random span ID (16 hex chars = 8 bytes)
  static generateSpanId(): string {
    return crypto.randomBytes(8).toString('hex');
  }

  // Create W3C traceparent header: version-traceId-spanId-flags
  static toTraceparent(traceId: string, spanId: string, sampled: boolean = true): string {
    const flags = sampled ? '01' : '00';
    return `00-${traceId}-${spanId}-${flags}`;
  }

  // Parse W3C traceparent header
  static fromTraceparent(header: string): { traceId: string; spanId: string; sampled: boolean } | null {
    const parts = header.split('-');
    if (parts.length !== 4) return null;
    const [version, traceId, spanId, flags] = parts;
    if (version !== '00') return null;
    if (traceId.length !== 32 || spanId.length !== 16) return null;
    // Validate hex
    if (!/^[0-9a-f]+$/.test(traceId) || !/^[0-9a-f]+$/.test(spanId)) return null;
    return { traceId, spanId, sampled: flags === '01' };
  }
}
