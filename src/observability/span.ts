import { TraceContext } from './trace-context';

export type SpanStatus = 'UNSET' | 'OK' | 'ERROR';

export interface SpanOptions {
  name: string;
  parentSpan?: Span;
  traceId?: string;
  attributes?: Record<string, string | number | boolean>;
}

export class Span {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | undefined;
  readonly name: string;
  readonly startTime: number;
  endTime: number | undefined;
  status: SpanStatus = 'UNSET';
  statusMessage: string | undefined;
  attributes: Record<string, string | number | boolean>;

  constructor(options: SpanOptions) {
    this.traceId = options.parentSpan?.traceId ?? options.traceId ?? TraceContext.generateTraceId();
    this.spanId = TraceContext.generateSpanId();
    this.parentSpanId = options.parentSpan?.spanId;
    this.name = options.name;
    this.startTime = Date.now();
    this.attributes = { ...(options.attributes ?? {}) };
  }

  setAttribute(key: string, value: string | number | boolean): this {
    this.attributes[key] = value;
    return this;
  }

  setStatus(status: SpanStatus, message?: string): this {
    this.status = status;
    this.statusMessage = message;
    return this;
  }

  end(): void {
    if (this.endTime === undefined) {
      this.endTime = Date.now();
      if (this.status === 'UNSET') {
        this.status = 'OK';
      }
    }
  }

  get durationMs(): number {
    const end = this.endTime ?? Date.now();
    return end - this.startTime;
  }

  get isEnded(): boolean {
    return this.endTime !== undefined;
  }

  toJSON(): Record<string, any> {
    return {
      traceId: this.traceId,
      spanId: this.spanId,
      parentSpanId: this.parentSpanId,
      name: this.name,
      startTime: this.startTime,
      endTime: this.endTime,
      durationMs: this.durationMs,
      status: this.status,
      statusMessage: this.statusMessage,
      attributes: this.attributes,
    };
  }

  toTraceparent(): string {
    return TraceContext.toTraceparent(this.traceId, this.spanId);
  }
}
