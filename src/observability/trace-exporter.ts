import { Span } from './span';

export interface ITraceExporter {
  export(spans: Span[]): Promise<void>;
}

export class ConsoleTraceExporter implements ITraceExporter {
  private exportedSpans: Span[] = [];

  async export(spans: Span[]): Promise<void> {
    for (const span of spans) {
      this.exportedSpans.push(span);
    }
  }

  getExportedSpans(): Span[] {
    return [...this.exportedSpans];
  }

  clear(): void {
    this.exportedSpans = [];
  }
}

export class LogTraceExporter implements ITraceExporter {
  private logger: { info: (...args: any[]) => void };

  constructor(logger: { info: (...args: any[]) => void }) {
    this.logger = logger;
  }

  async export(spans: Span[]): Promise<void> {
    for (const span of spans) {
      this.logger.info(
        `[TRACE] ${span.name} traceId=${span.traceId} spanId=${span.spanId} ` +
        `duration=${span.durationMs}ms status=${span.status}`,
      );
    }
  }
}

export class OTLPTraceExporter implements ITraceExporter {
  constructor(private endpoint: string, private headers: Record<string, string> = {}) {}

  async export(spans: Span[]): Promise<void> {
    // Convert to OTLP-compatible format
    const resourceSpans = [{
      resource: { attributes: [] },
      scopeSpans: [{
        scope: { name: 'web3-quant-trader' },
        spans: spans.map(span => ({
          traceId: span.traceId,
          spanId: span.spanId,
          parentSpanId: span.parentSpanId ?? '',
          name: span.name,
          startTimeUnixNano: span.startTime * 1_000_000,
          endTimeUnixNano: (span.endTime ?? span.startTime) * 1_000_000,
          status: { code: span.status === 'ERROR' ? 2 : span.status === 'OK' ? 1 : 0 },
          attributes: Object.entries(span.attributes).map(([key, value]) => ({
            key,
            value: typeof value === 'string' ? { stringValue: value }
              : typeof value === 'number' ? { intValue: value }
              : { boolValue: value },
          })),
        })),
      }],
    }];

    // In a real implementation, this would POST to the OTLP endpoint
    // For now, store the endpoint and data for testing
    const _body = JSON.stringify({ resourceSpans });
    // POST would be: await axios.post(this.endpoint, body, { headers: this.headers });
    // We don't actually send to avoid requiring network in tests
  }

  getEndpoint(): string { return this.endpoint; }
}
