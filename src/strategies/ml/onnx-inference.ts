import { getLogger } from '../../utils/logger';

/**
 * ONNX Model wrapper for running inference.
 *
 * Wraps an onnxruntime-node InferenceSession and exposes
 * a simple predict() method that takes a flat feature array.
 */
export class OnnxModel {
  private logger = getLogger();

  constructor(
    private session: any,
    private inputName: string,
    private inputShape: number[],
  ) {}

  /**
   * Run inference on a flat feature array.
   * @param features - Input feature values matching the model input dimensions.
   * @returns Prediction output as a number array.
   */
  async predict(features: number[]): Promise<number[]> {
    try {
      const ort = getOnnxRuntime();
      if (!ort) {
        throw new Error('onnxruntime-node is not available');
      }

      // Create a Float32 tensor from the feature array
      const tensor = new ort.Tensor('float32', Float32Array.from(features), this.inputShape);
      const feeds: Record<string, any> = { [this.inputName]: tensor };

      const results = await this.session.run(feeds);

      // Get the first output tensor
      const outputNames = Object.keys(results);
      if (outputNames.length === 0) {
        throw new Error('Model produced no output');
      }

      const outputTensor = results[outputNames[0]];
      return Array.from(outputTensor.data as Float32Array);
    } catch (err: any) {
      this.logger.error(`ONNX inference error: ${err.message}`);
      throw err;
    }
  }

  /**
   * Dispose of the underlying session to free resources.
   */
  async dispose(): Promise<void> {
    try {
      if (this.session && typeof this.session.release === 'function') {
        await this.session.release();
      }
    } catch {
      // Ignore disposal errors
    }
  }
}

// ---------------------------------------------------------------------------
// Module-level helpers
// ---------------------------------------------------------------------------

/** Cached reference to onnxruntime-node or null if unavailable. */
let _ort: any = undefined; // undefined = not checked yet, null = not available

/**
 * Attempt to dynamically load onnxruntime-node.
 * Returns the module or null if not installed.
 */
function getOnnxRuntime(): any {
  if (_ort === undefined) {
    try {
      // Use a dynamic require so it is resolved at runtime only
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      _ort = require('onnxruntime-node');
    } catch {
      _ort = null;
    }
  }
  return _ort;
}

/**
 * Check whether the ONNX runtime is available.
 * @returns true if onnxruntime-node can be loaded.
 */
export function isAvailable(): boolean {
  return getOnnxRuntime() !== null;
}

/**
 * Load an ONNX model from disk.
 *
 * @param modelPath - File system path to the .onnx model file.
 * @returns An OnnxModel instance ready for inference.
 * @throws If onnxruntime-node is not installed or the model fails to load.
 */
export async function loadModel(modelPath: string): Promise<OnnxModel> {
  const logger = getLogger();
  const ort = getOnnxRuntime();

  if (!ort) {
    throw new Error(
      'onnxruntime-node is not installed. Install it with: npm install onnxruntime-node',
    );
  }

  try {
    logger.info(`Loading ONNX model from: ${modelPath}`);
    const session = await ort.InferenceSession.create(modelPath);

    // Determine input name and shape from the model metadata
    const inputNames = session.inputNames as string[];
    if (!inputNames || inputNames.length === 0) {
      throw new Error('Model has no input tensors');
    }

    const inputName = inputNames[0];

    // Default shape: [1, N] where N will be determined from features at predict time
    // The actual shape from the model can vary, so we use a flexible default
    const inputShape = [1, -1]; // will be overridden at predict time

    logger.info(`ONNX model loaded: input="${inputName}", inputs=${inputNames.length}`);

    return new OnnxModel(session, inputName, inputShape);
  } catch (err: any) {
    logger.error(`Failed to load ONNX model from ${modelPath}: ${err.message}`);
    throw err;
  }
}

/**
 * Reset the cached ORT reference (for testing).
 */
export function _resetOrtCache(): void {
  _ort = undefined;
}
