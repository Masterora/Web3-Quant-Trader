import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FeatureFlagManager, FlagValue } from '../config/feature-flags';

describe('FeatureFlagManager', () => {
  let manager: FeatureFlagManager;

  beforeEach(() => {
    manager = new FeatureFlagManager();
  });

  it('setFlag / getValue: stores and retrieves boolean flag', () => {
    manager.setFlag('darkMode', true);
    expect(manager.getValue('darkMode')).toBe(true);
  });

  it('setFlag / getValue: stores and retrieves number flag', () => {
    manager.setFlag('rolloutPercent', 50);
    expect(manager.getValue('rolloutPercent')).toBe(50);
  });

  it('setFlag / getValue: stores and retrieves string flag', () => {
    manager.setFlag('theme', 'blue');
    expect(manager.getValue('theme')).toBe('blue');
  });

  it('setFlag / getValue: stores JSON object flag', () => {
    const config = { maxRetries: 3, timeout: 5000 };
    manager.setFlag('serviceConfig', config, 'json');
    expect(manager.getValue('serviceConfig')).toEqual(config);
  });

  it('isEnabled: returns true for boolean true flag', () => {
    manager.setFlag('feature', true, 'boolean');
    expect(manager.isEnabled('feature')).toBe(true);
  });

  it('isEnabled: returns false for boolean false flag', () => {
    manager.setFlag('feature', false, 'boolean');
    expect(manager.isEnabled('feature')).toBe(false);
  });

  it('isEnabled: returns false for non-existent flag', () => {
    expect(manager.isEnabled('nonexistent')).toBe(false);
  });

  it('isEnabled: percentage flag uses Math.random', () => {
    manager.setFlag('rollout', 50, 'percentage');
    // Mock Math.random to return 0.3 => 30 < 50 => true
    vi.spyOn(Math, 'random').mockReturnValue(0.3);
    expect(manager.isEnabled('rollout')).toBe(true);
    // Mock Math.random to return 0.8 => 80 >= 50 => false
    vi.spyOn(Math, 'random').mockReturnValue(0.8);
    expect(manager.isEnabled('rollout')).toBe(false);
    vi.restoreAllMocks();
  });

  it('onChanged: notifies handler on value change', () => {
    manager.setFlag('feature', true);
    const handler = vi.fn();
    manager.onChanged('feature', handler);
    manager.setFlag('feature', false);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('onChanged: does not notify if value unchanged', () => {
    manager.setFlag('feature', true);
    const handler = vi.fn();
    manager.onChanged('feature', handler);
    manager.setFlag('feature', true);
    expect(handler).not.toHaveBeenCalled();
  });

  it('onChanged: unsubscribe stops notifications', () => {
    manager.setFlag('feature', true);
    const handler = vi.fn();
    const unsub = manager.onChanged('feature', handler);
    unsub();
    manager.setFlag('feature', false);
    expect(handler).not.toHaveBeenCalled();
  });

  it('getAllFlags: returns all flags', () => {
    manager.setFlag('a', true);
    manager.setFlag('b', 42);
    const flags = manager.getAllFlags();
    expect(flags).toHaveLength(2);
    expect(flags.map(f => f.name).sort()).toEqual(['a', 'b']);
  });

  it('deleteFlag: removes flag', () => {
    manager.setFlag('feature', true);
    const result = manager.deleteFlag('feature');
    expect(result).toBe(true);
    expect(manager.getValue('feature')).toBeUndefined();
  });

  it('deleteFlag: returns false for non-existent', () => {
    expect(manager.deleteFlag('nonexistent')).toBe(false);
  });

  it('hasFlag: returns correct boolean', () => {
    expect(manager.hasFlag('feature')).toBe(false);
    manager.setFlag('feature', true);
    expect(manager.hasFlag('feature')).toBe(true);
  });

  it('getFlagCount: tracks count', () => {
    expect(manager.getFlagCount()).toBe(0);
    manager.setFlag('a', true);
    manager.setFlag('b', false);
    expect(manager.getFlagCount()).toBe(2);
    manager.deleteFlag('a');
    expect(manager.getFlagCount()).toBe(1);
  });

  it('inferType: correctly infers types', () => {
    manager.setFlag('bool', true);
    manager.setFlag('num', 42);
    manager.setFlag('str', 'hello');
    manager.setFlag('obj', { key: 'value' });
    const flags = manager.getAllFlags();
    const byName = new Map(flags.map(f => [f.name, f]));
    expect(byName.get('bool')!.type).toBe('boolean');
    expect(byName.get('num')!.type).toBe('percentage');
    expect(byName.get('str')!.type).toBe('string');
    expect(byName.get('obj')!.type).toBe('json');
  });

  it('setFlag: updates existing flag', () => {
    manager.setFlag('feature', true);
    manager.setFlag('feature', false);
    expect(manager.getValue('feature')).toBe(false);
    expect(manager.getFlagCount()).toBe(1);
  });

  it('multiple handlers on same flag', () => {
    manager.setFlag('feature', 'v1');
    const h1 = vi.fn();
    const h2 = vi.fn();
    manager.onChanged('feature', h1);
    manager.onChanged('feature', h2);
    manager.setFlag('feature', 'v2');
    expect(h1).toHaveBeenCalledOnce();
    expect(h2).toHaveBeenCalledOnce();
  });

  it('onChanged: passes new and old values', () => {
    manager.setFlag('feature', 'old');
    let captured: { newVal: FlagValue; oldVal: FlagValue } | null = null;
    manager.onChanged('feature', (newVal, oldVal) => {
      captured = { newVal, oldVal };
    });
    manager.setFlag('feature', 'new');
    expect(captured).toEqual({ newVal: 'new', oldVal: 'old' });
  });

  it('setFlag: sets updatedAt timestamp', () => {
    const before = Date.now();
    manager.setFlag('feature', true);
    const after = Date.now();
    const flags = manager.getAllFlags();
    const flag = flags[0];
    expect(flag.updatedAt).toBeGreaterThanOrEqual(before);
    expect(flag.updatedAt).toBeLessThanOrEqual(after);
  });
});
