import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import { startConfigWatcher } from '../config/hot-reload';

// Mock logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

// Mock YAML
vi.mock('yaml', () => ({
  default: {
    parse: vi.fn(),
  },
}));

// We need to import YAML after mocking
import YAML from 'yaml';

describe('Config Hot-Reload', () => {
  let mockWatcher: {
    on: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    _changeCallback?: (eventType: string, filename: string) => void;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    // Create a mock watcher
    mockWatcher = {
      on: vi.fn().mockReturnThis(),
      close: vi.fn(),
    };

    // Mock fs.watch to capture the callback and return our mock watcher
    vi.spyOn(fs, 'watch').mockImplementation((path: any, callback: any) => {
      mockWatcher._changeCallback = callback;
      return mockWatcher as any;
    });

    // Mock fs.existsSync to return true
    vi.spyOn(fs, 'existsSync').mockReturnValue(true);

    // Mock fs.readFileSync to return valid YAML content
    vi.spyOn(fs, 'readFileSync').mockReturnValue('mode: paper\n');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // Basic watcher setup
  // ---------------------------------------------------------------------------

  it('starts watching the config file', () => {
    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    expect(fs.watch).toHaveBeenCalledWith('/path/to/config.yaml', expect.any(Function));
    expect(typeof stop).toBe('function');

    stop();
  });

  it('returns a stop function that closes the watcher', () => {
    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    stop();

    expect(mockWatcher.close).toHaveBeenCalledOnce();
  });

  // ---------------------------------------------------------------------------
  // Valid reload
  // ---------------------------------------------------------------------------

  it('calls callback with new config when file changes and is valid', async () => {
    const mockConfig = { mode: 'paper' as const };

    // Mock YAML.parse to return valid config
    vi.mocked(YAML.parse).mockReturnValue({ mode: 'paper' });

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    // Simulate a file change event
    mockWatcher._changeCallback!('change', 'config.yaml');

    // Advance past debounce timer (300ms)
    await vi.advanceTimersByTimeAsync(400);

    // Callback should have been called with parsed config
    expect(callback).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ mode: 'paper' }));

    stop();
  });

  // ---------------------------------------------------------------------------
  // Invalid file: callback NOT called, old config kept
  // ---------------------------------------------------------------------------

  it('does not call callback when new config is invalid', async () => {
    // Mock YAML.parse to return something that will fail Zod validation
    vi.mocked(YAML.parse).mockReturnValue({ mode: 'invalid_mode_value_xyz' });

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    // Simulate a file change event
    mockWatcher._changeCallback!('change', 'config.yaml');

    // Advance past debounce timer
    await vi.advanceTimersByTimeAsync(400);

    // Callback should NOT have been called (validation failed)
    expect(callback).not.toHaveBeenCalled();

    stop();
  });

  // ---------------------------------------------------------------------------
  // File not found during reload
  // ---------------------------------------------------------------------------

  it('does not call callback when config file is missing during reload', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(false);

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    mockWatcher._changeCallback!('change', 'config.yaml');
    await vi.advanceTimersByTimeAsync(400);

    expect(callback).not.toHaveBeenCalled();

    stop();
  });

  // ---------------------------------------------------------------------------
  // Debouncing
  // ---------------------------------------------------------------------------

  it('debounces rapid file change events', async () => {
    vi.mocked(YAML.parse).mockReturnValue({ mode: 'paper' });

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    // Simulate rapid changes
    mockWatcher._changeCallback!('change', 'config.yaml');
    await vi.advanceTimersByTimeAsync(100);
    mockWatcher._changeCallback!('change', 'config.yaml');
    await vi.advanceTimersByTimeAsync(100);
    mockWatcher._changeCallback!('change', 'config.yaml');

    // Advance past debounce from the last change
    await vi.advanceTimersByTimeAsync(400);

    // Should only be called once despite 3 change events
    expect(callback).toHaveBeenCalledOnce();

    stop();
  });

  // ---------------------------------------------------------------------------
  // Ignores non-change events
  // ---------------------------------------------------------------------------

  it('ignores rename events (only handles change)', async () => {
    vi.mocked(YAML.parse).mockReturnValue({ mode: 'paper' });

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    // Simulate a rename event (not a change)
    mockWatcher._changeCallback!('rename', 'config.yaml');

    await vi.advanceTimersByTimeAsync(400);

    expect(callback).not.toHaveBeenCalled();

    stop();
  });

  // ---------------------------------------------------------------------------
  // YAML parse error
  // ---------------------------------------------------------------------------

  it('handles YAML parse errors gracefully', async () => {
    vi.mocked(YAML.parse).mockImplementation(() => {
      throw new Error('Invalid YAML syntax');
    });

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    mockWatcher._changeCallback!('change', 'config.yaml');
    await vi.advanceTimersByTimeAsync(400);

    // Should not call callback and should not throw
    expect(callback).not.toHaveBeenCalled();

    stop();
  });

  // ---------------------------------------------------------------------------
  // Stop function cleans up properly
  // ---------------------------------------------------------------------------

  it('stop function prevents further callbacks', async () => {
    vi.mocked(YAML.parse).mockReturnValue({ mode: 'paper' });

    const callback = vi.fn();
    const stop = startConfigWatcher('/path/to/config.yaml', callback);

    // Stop the watcher
    stop();

    // Even if we manage to trigger a change, it should be cleaned up
    expect(mockWatcher.close).toHaveBeenCalledOnce();
  });
});
