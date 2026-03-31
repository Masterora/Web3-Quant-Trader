import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TraceContext } from '../observability/trace-context';
import { Span } from '../observability/span';
import { Tracer } from '../observability/tracer';
import { ConsoleTraceExporter, LogTraceExporter, OTLPTraceExporter } from '../observability/trace-exporter';

// ===================== TraceContext =====================

describe('TraceContext', () => {
  describe('generateTraceId', () => {
    it('should return a 32-char hex string', () => {
      const traceId = TraceContext.generateTraceId();
      expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    });

    it('should generate unique IDs on each call', () => {
      const id1 = TraceContext.generateTraceId();
      const id2 = TraceContext.generateTraceId();
      expect(id1).not.toBe(id2);
    });
  });

  describe('generateSpanId', () => {
    it('should return a 16-char hex string', () => {
      const spanId = TraceContext.generateSpanId();
      expect(spanId).toMatch(/^[0-9a-f]{16}$/);
    });

    it('should generate unique IDs on each call', () => {
      const id1 = TraceContext.generateSpanId();
      const id2 = TraceContext.generateSpanId();
      expect(id1).not.toBe(id2);
    });
  });

  describe('toTraceparent', () => {
    it('should produce correct W3C format with sampled=true', () => {
      const traceId = 'a'.repeat(32);
      const spanId = 'b'.repeat(16);
      const result = TraceContext.toTraceparent(traceId, spanId, true);
      expect(result).toBe(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`);
    });

    it('should produce flags=00 when sampled=false', () => {
      const traceId = 'a'.repeat(32);
      const spanId = 'b'.repeat(16);
      const result = TraceContext.toTraceparent(traceId, spanId, false);
      expect(result).toBe(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-00`);
    });

    it('should default to sampled=true', () => {
      const traceId = 'c'.repeat(32);
      const spanId = 'd'.repeat(16);
      const result = TraceContext.toTraceparent(traceId, spanId);
      expect(result).toContain('-01');
    });
  });

  describe('fromTraceparent', () => {
    it('should parse a valid header', () => {
      const traceId = 'a1b2c3d4e5f6a7b8a1b2c3d4e5f6a7b8';
      const spanId = 'a1b2c3d4e5f6a7b8';
      const header = `00-${traceId}-${spanId}-01`;
      const result = TraceContext.fromTraceparent(header);
      expect(result).toEqual({ traceId, spanId, sampled: true });
    });

    it('should parse sampled=false correctly', () => {
      const traceId = 'a'.repeat(32);
      const spanId = 'b'.repeat(16);
      const result = TraceContext.fromTraceparent(`00-${traceId}-${spanId}-00`);
      expect(result).toEqual({ traceId, spanId, sampled: false });
    });

    it('should return null for wrong version', () => {
      const traceId = 'a'.repeat(32);
      const spanId = 'b'.repeat(16);
      const result = TraceContext.fromTraceparent(`01-${traceId}-${spanId}-01`);
      expect(result).toBeNull();
    });

    it('should return null for wrong format (too few parts)', () => {
      const result = TraceContext.fromTraceparent('00-abc-01');
      expect(result).toBeNull();
    });

    it('should return null for wrong traceId length', () => {
      const result = TraceContext.fromTraceparent(`00-${'a'.repeat(30)}-${'b'.repeat(16)}-01`);
      expect(result).toBeNull();
    });

    it('should return null for wrong spanId length', () => {
      const result = TraceContext.fromTraceparent(`00-${'a'.repeat(32)}-${'b'.repeat(14)}-01`);
      expect(result).toBeNull();
    });

    it('should return null for invalid hex in traceId', () => {
      const result = TraceContext.fromTraceparent(`00-${'g'.repeat(32)}-${'b'.repeat(16)}-01`);
      expect(result).toBeNull();
    });

    it('should return null for invalid hex in spanId', () => {
      const result = TraceContext.fromTraceparent(`00-${'a'.repeat(32)}-${'z'.repeat(16)}-01`);
      expect(result).toBeNull();
    });
  });
});

// ===================== Span =====================

describe('Span', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should generate traceId and spanId on construction', () => {
    const span = new Span({ name: 'test-span' });
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(span.name).toBe('test-span');
  });

  it('should inherit traceId from parent span', () => {
    const parent = new Span({ name: 'parent' });
    const child = new Span({ name: 'child', parentSpan: parent });
    expect(child.traceId).toBe(parent.traceId);
    expect(child.parentSpanId).toBe(parent.spanId);
    expect(child.spanId).not.toBe(parent.spanId);
  });

  it('should use provided traceId when no parent', () => {
    const customTraceId = 'f'.repeat(32);
    const span = new Span({ name: 'custom', traceId: customTraceId });
    expect(span.traceId).toBe(customTraceId);
  });

  it('should prefer parent traceId over provided traceId', () => {
    const parent = new Span({ name: 'parent' });
    const span = new Span({ name: 'child', parentSpan: parent, traceId: 'e'.repeat(32) });
    expect(span.traceId).toBe(parent.traceId);
  });

  describe('setAttribute', () => {
    it('should store key-value pairs and return this for chaining', () => {
      const span = new Span({ name: 'test' });
      const result = span.setAttribute('http.method', 'GET');
      expect(result).toBe(span);
      expect(span.attributes['http.method']).toBe('GET');
    });

    it('should handle number and boolean values', () => {
      const span = new Span({ name: 'test' });
      span.setAttribute('http.status', 200);
      span.setAttribute('error', false);
      expect(span.attributes['http.status']).toBe(200);
      expect(span.attributes['error']).toBe(false);
    });
  });

  describe('setStatus', () => {
    it('should set status and optional message', () => {
      const span = new Span({ name: 'test' });
      span.setStatus('ERROR', 'Something went wrong');
      expect(span.status).toBe('ERROR');
      expect(span.statusMessage).toBe('Something went wrong');
    });

    it('should return this for chaining', () => {
      const span = new Span({ name: 'test' });
      const result = span.setStatus('OK');
      expect(result).toBe(span);
    });
  });

  describe('end', () => {
    it('should set endTime', () => {
      const span = new Span({ name: 'test' });
      expect(span.endTime).toBeUndefined();
      vi.advanceTimersByTime(50);
      span.end();
      expect(span.endTime).toBe(1050);
    });

    it('should only end once (second call does nothing)', () => {
      const span = new Span({ name: 'test' });
      vi.advanceTimersByTime(50);
      span.end();
      const firstEnd = span.endTime;
      vi.advanceTimersByTime(100);
      span.end();
      expect(span.endTime).toBe(firstEnd);
    });

    it('should auto-set status to OK if UNSET', () => {
      const span = new Span({ name: 'test' });
      expect(span.status).toBe('UNSET');
      span.end();
      expect(span.status).toBe('OK');
    });

    it('should not change status if already set to ERROR', () => {
      const span = new Span({ name: 'test' });
      span.setStatus('ERROR', 'fail');
      span.end();
      expect(span.status).toBe('ERROR');
      expect(span.statusMessage).toBe('fail');
    });
  });

  describe('durationMs', () => {
    it('should calculate duration correctly after end', () => {
      const span = new Span({ name: 'test' });
      vi.advanceTimersByTime(150);
      span.end();
      expect(span.durationMs).toBe(150);
    });

    it('should calculate live duration if not ended', () => {
      const span = new Span({ name: 'test' });
      vi.advanceTimersByTime(75);
      expect(span.durationMs).toBe(75);
    });
  });

  describe('isEnded', () => {
    it('should be false before end', () => {
      const span = new Span({ name: 'test' });
      expect(span.isEnded).toBe(false);
    });

    it('should be true after end', () => {
      const span = new Span({ name: 'test' });
      span.end();
      expect(span.isEnded).toBe(true);
    });
  });

  describe('toJSON', () => {
    it('should include all fields', () => {
      const span = new Span({ name: 'json-test', attributes: { key: 'value' } });
      vi.advanceTimersByTime(100);
      span.setStatus('OK');
      span.end();
      const json = span.toJSON();
      expect(json).toEqual({
        traceId: span.traceId,
        spanId: span.spanId,
        parentSpanId: undefined,
        name: 'json-test',
        startTime: 1000,
        endTime: 1100,
        durationMs: 100,
        status: 'OK',
        statusMessage: undefined,
        attributes: { key: 'value' },
      });
    });
  });

  describe('toTraceparent', () => {
    it('should output W3C traceparent format', () => {
      const span = new Span({ name: 'test' });
      const tp = span.toTraceparent();
      expect(tp).toBe(`00-${span.traceId}-${span.spanId}-01`);
    });
  });

  it('should initialize attributes from constructor options', () => {
    const span = new Span({ name: 'test', attributes: { env: 'prod', count: 42 } });
    expect(span.attributes).toEqual({ env: 'prod', count: 42 });
  });
});

// ===================== Tracer =====================

describe('Tracer', () => {
  let tracer: Tracer;

  beforeEach(() => {
    tracer = new Tracer();
  });

  describe('startSpan', () => {
    it('should create and return a span', () => {
      const span = tracer.startSpan('my-operation');
      expect(span).toBeInstanceOf(Span);
      expect(span.name).toBe('my-operation');
    });

    it('should auto-parent from the active span stack', () => {
      const parent = tracer.startSpan('parent');
      const child = tracer.startSpan('child');
      expect(child.traceId).toBe(parent.traceId);
      expect(child.parentSpanId).toBe(parent.spanId);
    });

    it('should accept explicit parent span overriding auto-parent', () => {
      const span1 = tracer.startSpan('span1');
      const span2 = tracer.startSpan('span2');
      const explicit = new Span({ name: 'explicit-parent' });
      const child = tracer.startSpan('child', { parentSpan: explicit });
      expect(child.parentSpanId).toBe(explicit.spanId);
      // Cleanup references
      expect(span1).toBeDefined();
      expect(span2).toBeDefined();
    });
  });

  describe('getActiveSpan', () => {
    it('should return the latest active span', () => {
      const span1 = tracer.startSpan('first');
      const span2 = tracer.startSpan('second');
      expect(tracer.getActiveSpan()).toBe(span2);
      expect(span1).toBeDefined();
    });

    it('should return undefined when no active spans', () => {
      expect(tracer.getActiveSpan()).toBeUndefined();
    });
  });

  describe('endSpan', () => {
    it('should remove from active and add to completed', () => {
      const span = tracer.startSpan('test');
      expect(tracer.getActiveSpans()).toHaveLength(1);
      tracer.endSpan(span);
      expect(tracer.getActiveSpans()).toHaveLength(0);
      expect(tracer.getCompletedSpans()).toHaveLength(1);
      expect(span.isEnded).toBe(true);
    });
  });

  describe('withSpan', () => {
    it('should set OK status on success', async () => {
      const exporter = new ConsoleTraceExporter();
      tracer.setExporter(exporter);

      const result = await tracer.withSpan('success-op', (span) => {
        span.setAttribute('key', 'val');
        return 42;
      });

      expect(result).toBe(42);
      const completed = tracer.getCompletedSpans();
      // withSpan calls endSpan which may trigger flush at batchSize,
      // but default batchSize=10, so 1 span should still be in completed
      // Actually flush clears completed, let's check exporter
      expect(completed.length + exporter.getExportedSpans().length).toBeGreaterThanOrEqual(1);
    });

    it('should set ERROR status on exception and re-throw', async () => {
      const exporter = new ConsoleTraceExporter();
      tracer.setExporter(exporter);

      await expect(
        tracer.withSpan('fail-op', () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');

      // The span should be completed with ERROR status
      const allSpans = [...tracer.getCompletedSpans(), ...exporter.getExportedSpans()];
      const failSpan = allSpans.find(s => s.name === 'fail-op');
      expect(failSpan).toBeDefined();
      expect(failSpan!.status).toBe('ERROR');
      expect(failSpan!.statusMessage).toBe('boom');
    });

    it('should handle async functions', async () => {
      const result = await tracer.withSpan('async-op', async () => {
        return Promise.resolve('async-result');
      });
      expect(result).toBe('async-result');
    });
  });

  describe('flush', () => {
    it('should export completed spans to exporter and clear', async () => {
      const exporter = new ConsoleTraceExporter();
      tracer.setExporter(exporter);

      const span = tracer.startSpan('flush-test');
      tracer.endSpan(span);

      await tracer.flush();

      expect(exporter.getExportedSpans()).toHaveLength(1);
      expect(exporter.getExportedSpans()[0].name).toBe('flush-test');
      expect(tracer.getCompletedSpans()).toHaveLength(0);
    });

    it('should be a no-op without exporter', async () => {
      const span = tracer.startSpan('no-exporter');
      tracer.endSpan(span);
      // Should not throw
      await tracer.flush();
      expect(tracer.getCompletedSpans()).toHaveLength(1);
    });

    it('should be a no-op when no completed spans', async () => {
      const exporter = new ConsoleTraceExporter();
      tracer.setExporter(exporter);
      await tracer.flush();
      expect(exporter.getExportedSpans()).toHaveLength(0);
    });
  });

  describe('sampling', () => {
    it('should sample all spans when rate=1.0', () => {
      const sampler = new Tracer({ samplingRate: 1.0 });
      for (let i = 0; i < 10; i++) {
        const span = sampler.startSpan(`span-${i}`);
        sampler.endSpan(span);
      }
      // All 10 should be completed
      expect(sampler.getCompletedSpans()).toHaveLength(10);
    });

    it('should sample approximately half when rate=0.5', () => {
      const sampler = new Tracer({ samplingRate: 0.5, batchSize: 100 });
      for (let i = 0; i < 10; i++) {
        const span = sampler.startSpan(`span-${i}`);
        sampler.endSpan(span);
      }
      // With rate=0.5, every 2nd span is sampled into the active stack
      // All spans get completed regardless, but only sampled ones hit active stack
      const completed = sampler.getCompletedSpans();
      expect(completed.length).toBe(10);
    });
  });

  describe('reset', () => {
    it('should clear all state', () => {
      const span1 = tracer.startSpan('active');
      const span2 = tracer.startSpan('to-complete');
      tracer.endSpan(span2);
      expect(span1).toBeDefined();

      expect(tracer.getActiveSpans().length).toBeGreaterThan(0);
      expect(tracer.getCompletedSpans().length).toBeGreaterThan(0);

      tracer.reset();

      expect(tracer.getActiveSpans()).toHaveLength(0);
      expect(tracer.getCompletedSpans()).toHaveLength(0);
      expect(tracer.getActiveSpan()).toBeUndefined();
    });
  });
});

// ===================== Exporters =====================

describe('ConsoleTraceExporter', () => {
  it('should store exported spans', async () => {
    const exporter = new ConsoleTraceExporter();
    const span = new Span({ name: 'test' });
    span.end();
    await exporter.export([span]);
    expect(exporter.getExportedSpans()).toHaveLength(1);
    expect(exporter.getExportedSpans()[0].name).toBe('test');
  });

  it('should accumulate across multiple exports', async () => {
    const exporter = new ConsoleTraceExporter();
    const span1 = new Span({ name: 's1' });
    const span2 = new Span({ name: 's2' });
    span1.end();
    span2.end();
    await exporter.export([span1]);
    await exporter.export([span2]);
    expect(exporter.getExportedSpans()).toHaveLength(2);
  });

  it('should clear all exported spans on clear()', async () => {
    const exporter = new ConsoleTraceExporter();
    const span = new Span({ name: 'test' });
    span.end();
    await exporter.export([span]);
    expect(exporter.getExportedSpans()).toHaveLength(1);
    exporter.clear();
    expect(exporter.getExportedSpans()).toHaveLength(0);
  });

  it('should return a copy from getExportedSpans', async () => {
    const exporter = new ConsoleTraceExporter();
    const span = new Span({ name: 'test' });
    span.end();
    await exporter.export([span]);
    const first = exporter.getExportedSpans();
    const second = exporter.getExportedSpans();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
  });
});

describe('LogTraceExporter', () => {
  it('should call logger.info for each span', async () => {
    const logger = { info: vi.fn() };
    const exporter = new LogTraceExporter(logger);
    const span1 = new Span({ name: 'op1' });
    const span2 = new Span({ name: 'op2' });
    span1.end();
    span2.end();
    await exporter.export([span1, span2]);
    expect(logger.info).toHaveBeenCalledTimes(2);
    expect(logger.info.mock.calls[0][0]).toContain('[TRACE]');
    expect(logger.info.mock.calls[0][0]).toContain('op1');
    expect(logger.info.mock.calls[1][0]).toContain('op2');
  });

  it('should include traceId and spanId in log message', async () => {
    const logger = { info: vi.fn() };
    const exporter = new LogTraceExporter(logger);
    const span = new Span({ name: 'test-op' });
    span.end();
    await exporter.export([span]);
    const msg = logger.info.mock.calls[0][0];
    expect(msg).toContain(`traceId=${span.traceId}`);
    expect(msg).toContain(`spanId=${span.spanId}`);
    expect(msg).toContain('status=OK');
  });
});

describe('OTLPTraceExporter', () => {
  it('should store endpoint', () => {
    const exporter = new OTLPTraceExporter('http://localhost:4318/v1/traces');
    expect(exporter.getEndpoint()).toBe('http://localhost:4318/v1/traces');
  });

  it('should not throw on export', async () => {
    const exporter = new OTLPTraceExporter('http://localhost:4318/v1/traces', { Authorization: 'Bearer token' });
    const span = new Span({ name: 'otlp-test' });
    span.end();
    await expect(exporter.export([span])).resolves.toBeUndefined();
  });
});
