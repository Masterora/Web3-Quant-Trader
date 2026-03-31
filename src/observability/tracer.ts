import { Span, SpanOptions } from './span';
import { ITraceExporter } from './trace-exporter';

export class Tracer {
  private activeSpanStack: Span[] = [];
  private completedSpans: Span[] = [];
  private exporter: ITraceExporter | null = null;
  private batchSize: number;
  private samplingRate: number;
  private sampleCounter: number = 0;

  constructor(options?: { batchSize?: number; samplingRate?: number }) {
    this.batchSize = options?.batchSize ?? 10;
    this.samplingRate = options?.samplingRate ?? 1.0;  // 1.0 = sample everything
  }

  setExporter(exporter: ITraceExporter): void {
    this.exporter = exporter;
  }

  startSpan(name: string, options?: Partial<SpanOptions>): Span {
    // Sampling check
    this.sampleCounter++;
    const shouldSample = this.samplingRate >= 1.0 || (this.sampleCounter % Math.round(1 / this.samplingRate)) === 0;

    const parentSpan = options?.parentSpan ?? this.getActiveSpan();
    const span = new Span({
      name,
      parentSpan,
      traceId: options?.traceId,
      attributes: options?.attributes,
    });

    if (shouldSample) {
      this.activeSpanStack.push(span);
    }

    return span;
  }

  endSpan(span: Span): void {
    span.end();

    // Remove from active stack
    const idx = this.activeSpanStack.indexOf(span);
    if (idx !== -1) {
      this.activeSpanStack.splice(idx, 1);
    }

    this.completedSpans.push(span);

    // Auto-flush when batch size reached
    if (this.completedSpans.length >= this.batchSize) {
      this.flush().catch(() => {}); // fire-and-forget
    }
  }

  getActiveSpan(): Span | undefined {
    return this.activeSpanStack.length > 0
      ? this.activeSpanStack[this.activeSpanStack.length - 1]
      : undefined;
  }

  async withSpan<T>(name: string, fn: (span: Span) => T | Promise<T>, options?: Partial<SpanOptions>): Promise<T> {
    const span = this.startSpan(name, options);
    try {
      const result = await fn(span);
      span.setStatus('OK');
      return result;
    } catch (err) {
      span.setStatus('ERROR', err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.endSpan(span);
    }
  }

  async flush(): Promise<void> {
    if (this.completedSpans.length === 0 || !this.exporter) return;
    const spans = [...this.completedSpans];
    this.completedSpans = [];
    await this.exporter.export(spans);
  }

  getCompletedSpans(): Span[] {
    return [...this.completedSpans];
  }

  getActiveSpans(): Span[] {
    return [...this.activeSpanStack];
  }

  reset(): void {
    this.activeSpanStack = [];
    this.completedSpans = [];
    this.sampleCounter = 0;
  }
}
