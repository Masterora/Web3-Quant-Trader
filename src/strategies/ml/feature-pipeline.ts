import fs from 'fs';
import { getLogger } from '../../utils/logger';

/**
 * Normalization statistics for a single feature.
 * Used to standardize features to zero mean and unit variance.
 */
export interface FeatureStats {
  mean: number;
  std: number;
}

/**
 * Full normalization statistics for a feature pipeline.
 */
export interface NormalizationStats {
  featureNames: string[];
  stats: FeatureStats[];
}

/**
 * Pipeline configuration: which features to use and their normalization stats.
 */
export interface PipelineConfig {
  featureSubset: string[];
  normalization: NormalizationStats;
}

/**
 * Normalize a single feature array using pre-computed mean/std stats.
 *
 * z = (x - mean) / std
 *
 * If std is zero or very small, the feature is set to 0 to avoid division by zero.
 *
 * @param features - Raw feature values
 * @param stats - Pre-computed normalization statistics (mean/std per feature)
 * @returns Normalized feature values
 */
export function normalize(features: number[], stats: NormalizationStats): number[] {
  const logger = getLogger();

  if (features.length !== stats.stats.length) {
    logger.warn(
      `Feature count mismatch: got ${features.length}, expected ${stats.stats.length}. ` +
      'Padding/truncating to match.',
    );
  }

  const result: number[] = [];
  const len = Math.min(features.length, stats.stats.length);

  for (let i = 0; i < len; i++) {
    const { mean, std } = stats.stats[i];
    if (std < 1e-10) {
      // Constant feature: just center it
      result.push(0);
    } else {
      result.push((features[i] - mean) / std);
    }
  }

  return result;
}

/**
 * Compute normalization statistics from a matrix of training features.
 *
 * @param featureMatrix - 2D array [samples][features]
 * @param featureNames - Names for each feature column
 * @returns NormalizationStats with mean/std for each feature
 */
export function computeNormalizationStats(
  featureMatrix: number[][],
  featureNames: string[],
): NormalizationStats {
  if (featureMatrix.length === 0) {
    return { featureNames, stats: featureNames.map(() => ({ mean: 0, std: 1 })) };
  }

  const numFeatures = featureMatrix[0].length;
  const n = featureMatrix.length;
  const stats: FeatureStats[] = [];

  for (let f = 0; f < numFeatures; f++) {
    let sum = 0;
    let sumSq = 0;

    for (let i = 0; i < n; i++) {
      const val = featureMatrix[i][f];
      sum += val;
      sumSq += val * val;
    }

    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    const std = variance > 0 ? Math.sqrt(variance) : 0;

    stats.push({ mean, std });
  }

  return { featureNames, stats };
}

/**
 * Select a subset of features from a full feature row.
 *
 * @param fullFeatures - Complete feature row
 * @param allFeatureNames - Names of all features in the full row
 * @param subset - Names of features to select
 * @returns Array containing only the selected features, in the order specified by subset
 */
export function selectFeatures(
  fullFeatures: number[],
  allFeatureNames: string[],
  subset: string[],
): number[] {
  const indexMap = new Map<string, number>();
  for (let i = 0; i < allFeatureNames.length; i++) {
    indexMap.set(allFeatureNames[i], i);
  }

  const result: number[] = [];
  for (const name of subset) {
    const idx = indexMap.get(name);
    if (idx !== undefined && idx < fullFeatures.length) {
      result.push(fullFeatures[idx]);
    } else {
      result.push(0); // Missing features default to 0
    }
  }

  return result;
}

/**
 * Save a pipeline configuration to a JSON file.
 *
 * @param filePath - Path to write the configuration
 * @param config - Pipeline configuration to save
 */
export function savePipelineConfig(filePath: string, config: PipelineConfig): void {
  const logger = getLogger();
  try {
    const json = JSON.stringify(config, null, 2);
    fs.writeFileSync(filePath, json, 'utf-8');
    logger.info(`Pipeline config saved to: ${filePath}`);
  } catch (err: any) {
    logger.error(`Failed to save pipeline config to ${filePath}: ${err.message}`);
    throw err;
  }
}

/**
 * Load a pipeline configuration from a JSON file.
 *
 * @param filePath - Path to read the configuration from
 * @returns Parsed PipelineConfig
 */
export function loadPipelineConfig(filePath: string): PipelineConfig {
  const logger = getLogger();
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const config = JSON.parse(raw) as PipelineConfig;

    // Basic validation
    if (!Array.isArray(config.featureSubset)) {
      throw new Error('Invalid pipeline config: featureSubset must be an array');
    }
    if (!config.normalization || !Array.isArray(config.normalization.stats)) {
      throw new Error('Invalid pipeline config: normalization.stats must be an array');
    }

    logger.info(`Pipeline config loaded from: ${filePath} (${config.featureSubset.length} features)`);
    return config;
  } catch (err: any) {
    logger.error(`Failed to load pipeline config from ${filePath}: ${err.message}`);
    throw err;
  }
}
