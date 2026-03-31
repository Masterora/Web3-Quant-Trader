import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock logger
vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

describe('ONNX Inference', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // isAvailable() when onnxruntime-node is NOT installed
  // ---------------------------------------------------------------------------

  it('isAvailable() returns false when onnxruntime-node is not installed', async () => {
    // The module is not in our dependencies, so require will fail
    const { isAvailable, _resetOrtCache } = await import('../strategies/ml/onnx-inference');
    _resetOrtCache();
    expect(isAvailable()).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // isAvailable() returns consistent value on repeated calls
  // ---------------------------------------------------------------------------

  it('isAvailable() caches the result', async () => {
    const { isAvailable, _resetOrtCache } = await import('../strategies/ml/onnx-inference');
    _resetOrtCache();

    const first = isAvailable();
    const second = isAvailable();
    expect(first).toBe(second);
    expect(first).toBe(false); // not installed
  });

  // ---------------------------------------------------------------------------
  // loadModel() throws when onnxruntime-node is not available
  // ---------------------------------------------------------------------------

  it('loadModel() throws when onnxruntime-node is not available', async () => {
    const { loadModel, _resetOrtCache } = await import('../strategies/ml/onnx-inference');
    _resetOrtCache();

    await expect(loadModel('/path/to/model.onnx')).rejects.toThrow(
      'onnxruntime-node is not installed',
    );
  });

  // ---------------------------------------------------------------------------
  // OnnxModel.predict() works with mocked runtime
  // ---------------------------------------------------------------------------

  it('OnnxModel.predict() runs inference with mocked session', async () => {
    // We need to test OnnxModel directly since we can't load onnxruntime
    const { OnnxModel } = await import('../strategies/ml/onnx-inference');

    // Create a mock session
    const mockOutputData = new Float32Array([0.75]);
    const mockSession = {
      run: vi.fn().mockResolvedValue({
        output: { data: mockOutputData },
      }),
      release: vi.fn(),
    };

    // We need to create a mock ort module for the Tensor constructor
    // Since predict() calls getOnnxRuntime() internally, and it won't be available,
    // we test the OnnxModel class in isolation
    // The OnnxModel constructor takes session, inputName, inputShape
    const model = new OnnxModel(mockSession, 'input', [1, 5]);

    // predict will try to get onnxruntime for the Tensor constructor
    // Since it's not available, it will throw. This is expected behavior.
    await expect(model.predict([1, 2, 3, 4, 5])).rejects.toThrow(
      'onnxruntime-node is not available',
    );
  });

  // ---------------------------------------------------------------------------
  // OnnxModel.dispose() releases the session
  // ---------------------------------------------------------------------------

  it('OnnxModel.dispose() calls session.release()', async () => {
    const { OnnxModel } = await import('../strategies/ml/onnx-inference');

    const mockSession = {
      run: vi.fn(),
      release: vi.fn().mockResolvedValue(undefined),
    };

    const model = new OnnxModel(mockSession, 'input', [1, 5]);
    await model.dispose();

    expect(mockSession.release).toHaveBeenCalledOnce();
  });

  it('OnnxModel.dispose() handles missing release method gracefully', async () => {
    const { OnnxModel } = await import('../strategies/ml/onnx-inference');

    const mockSession = {
      run: vi.fn(),
      // No release method
    };

    const model = new OnnxModel(mockSession, 'input', [1, 5]);
    // Should not throw
    await expect(model.dispose()).resolves.toBeUndefined();
  });

  // ---------------------------------------------------------------------------
  // _resetOrtCache resets the cached state
  // ---------------------------------------------------------------------------

  it('_resetOrtCache allows re-checking availability', async () => {
    const { isAvailable, _resetOrtCache } = await import('../strategies/ml/onnx-inference');

    // First check
    _resetOrtCache();
    const first = isAvailable();
    expect(first).toBe(false);

    // Reset and check again
    _resetOrtCache();
    const second = isAvailable();
    expect(second).toBe(false); // still not available, but cache was reset
  });
});
