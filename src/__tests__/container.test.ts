import { describe, it, expect, beforeEach } from 'vitest';
import { Container } from '../core/container';

describe('Container', () => {
  let container: Container;

  beforeEach(() => {
    container = new Container();
  });

  it('registers and resolves a singleton service', () => {
    const token = Symbol('test');
    let callCount = 0;
    container.register(token, () => {
      callCount++;
      return { value: 42 };
    });

    const a = container.get<{ value: number }>(token);
    const b = container.get<{ value: number }>(token);

    expect(a.value).toBe(42);
    expect(a).toBe(b); // same instance
    expect(callCount).toBe(1); // factory called only once
  });

  it('registers and resolves a transient service', () => {
    const token = Symbol('transient');
    let callCount = 0;
    container.register(token, () => {
      callCount++;
      return { id: callCount };
    }, false);

    const a = container.get<{ id: number }>(token);
    const b = container.get<{ id: number }>(token);

    expect(a).not.toBe(b); // different instances
    expect(a.id).toBe(1);
    expect(b.id).toBe(2);
  });

  it('throws on unregistered token', () => {
    const token = Symbol('missing');
    expect(() => container.get(token)).toThrow('Service not registered');
  });

  it('has() checks registration', () => {
    const token = Symbol('check');
    expect(container.has(token)).toBe(false);
    container.register(token, () => 'hello');
    expect(container.has(token)).toBe(true);
  });

  it('reset() clears all registrations', () => {
    const token = Symbol('toReset');
    container.register(token, () => 'value');
    expect(container.has(token)).toBe(true);
    container.reset();
    expect(container.has(token)).toBe(false);
  });

  it('clearInstance() forces re-creation', () => {
    const token = Symbol('clearable');
    let callCount = 0;
    container.register(token, () => ++callCount);

    expect(container.get(token)).toBe(1);
    expect(container.get(token)).toBe(1); // cached
    container.clearInstance(token);
    expect(container.get(token)).toBe(2); // re-created
  });
});
