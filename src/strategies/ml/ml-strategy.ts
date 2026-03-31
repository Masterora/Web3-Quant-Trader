import { BaseStrategy } from '../base-strategy';
import { Candle, TradeSignal } from '../../utils/types';
import { extractFeatures, FeatureSet } from './feature-engineering';
import { sma, ema, rsi, bollingerBands, lastValid } from '../../data/indicators';
import { getLogger } from '../../utils/logger';
import { isAvailable as isOnnxAvailable, loadModel, OnnxModel } from './onnx-inference';

/**
 * Configuration for the ML strategy's ONNX model path.
 */
export interface MLStrategyConfig {
  modelPath?: string;
}

/**
 * ML Prediction Strategy
 *
 * A statistical machine-learning approach that can optionally use an ONNX
 * model for inference when onnxruntime-node is available.
 *
 * When ONNX is available and a model path is configured:
 *   - Uses the ONNX model for prediction
 *
 * Otherwise falls back to the built-in statistical ensemble of three scoring models:
 *   1. Weighted feature scoring (logistic-regression style)
 *   2. Multi-timeframe momentum scoring
 *   3. Mean-reversion scoring (deviation from moving averages)
 *
 * Weights are "trained" via a simple gradient-free optimization on the
 * most recent 200 candles: for each feature we compute the correlation
 * between that feature's values and future 1-candle returns, then use
 * the correlation as the feature weight.
 */
export class MLStrategy extends BaseStrategy {
  name = 'ml_prediction';

  /** Learned feature weights (updated every analyze call). */
  private weights: number[] = [];

  /** Minimum candles needed to produce a meaningful signal. */
  private readonly minCandles = 200;

  private logger = getLogger();

  /** Optional ONNX model for inference. */
  private onnxModel: OnnxModel | null = null;

  /** Whether ONNX inference is being used. */
  private useOnnx = false;

  /** Configuration: optional ONNX model path. */
  private config: MLStrategyConfig;

  constructor(config?: MLStrategyConfig) {
    super();
    this.config = config ?? {};
  }

  getMinCandlesRequired(): number {
    return this.minCandles;
  }

  /**
   * Lifecycle hook: attempt to load the ONNX model if configured and available.
   */
  async initialize(): Promise<void> {
    if (this.config.modelPath && isOnnxAvailable()) {
      try {
        this.logger.info(`Loading ONNX model for ML strategy: ${this.config.modelPath}`);
        this.onnxModel = await loadModel(this.config.modelPath);
        this.useOnnx = true;
        this.logger.info('ONNX model loaded successfully; using ONNX inference');
      } catch (err: any) {
        this.logger.warn(`Failed to load ONNX model, falling back to statistical ensemble: ${err.message}`);
        this.onnxModel = null;
        this.useOnnx = false;
      }
    } else {
      if (this.config.modelPath && !isOnnxAvailable()) {
        this.logger.info('ONNX model path configured but onnxruntime-node is not available; using statistical ensemble');
      }
      this.useOnnx = false;
    }
  }

  /**
   * Lifecycle hook: dispose of the ONNX model session.
   */
  async dispose(): Promise<void> {
    if (this.onnxModel) {
      await this.onnxModel.dispose();
      this.onnxModel = null;
      this.useOnnx = false;
    }
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    try {
      if (candles.length < this.minCandles) {
        return this.createSignal('HOLD', 0, pair, currentPrice,
          `ML: insufficient data (${candles.length}/${this.minCandles} candles)`);
      }

      // Use last 200 candles for weight training + current prediction
      const window = candles.slice(-this.minCandles);

      // 1. Extract features
      const featureSet = extractFeatures(window, true);

      // Try ONNX inference if available
      if (this.useOnnx && this.onnxModel) {
        return this.analyzeWithOnnx(featureSet, window, pair, currentPrice);
      }

      // Fall back to statistical ensemble
      return this.analyzeWithEnsemble(featureSet, window, pair, currentPrice);
    } catch (error) {
      this.logger.error('MLStrategy.analyze error', { error: (error as Error).message, pair });
      return this.createSignal('HOLD', 0, pair, currentPrice,
        `ML: analysis error - ${(error as Error).message}`);
    }
  }

  // ----------------------------------------------------------------
  // ONNX inference path
  // ----------------------------------------------------------------

  /**
   * Run prediction using the loaded ONNX model.
   */
  private async analyzeWithOnnx(
    featureSet: FeatureSet,
    _window: Candle[],
    pair: string,
    currentPrice: number,
  ): Promise<TradeSignal> {
    const latestFeatures = featureSet.features[featureSet.features.length - 1];

    try {
      const prediction = await this.onnxModel!.predict(latestFeatures);

      // Interpret output: assume single value in [-1, 1] range (or apply tanh)
      const rawScore = prediction.length > 0 ? prediction[0] : 0;
      const score = Math.tanh(rawScore);
      const strength = Math.abs(score);

      const SIGNAL_THRESHOLD = 0.15;

      this.logger.debug('ML ONNX prediction', {
        pair,
        rawScore: rawScore.toFixed(4),
        score: score.toFixed(4),
        strength: strength.toFixed(4),
      });

      if (score > SIGNAL_THRESHOLD && strength > 0.1) {
        return this.createSignal('BUY', strength, pair, currentPrice,
          `ML ONNX BUY: score=${score.toFixed(3)}`,
          { onnxScore: score, source: 'onnx' },
        );
      }

      if (score < -SIGNAL_THRESHOLD && strength > 0.1) {
        return this.createSignal('SELL', strength, pair, currentPrice,
          `ML ONNX SELL: score=${score.toFixed(3)}`,
          { onnxScore: score, source: 'onnx' },
        );
      }

      return this.createSignal('HOLD', 0, pair, currentPrice,
        `ML ONNX HOLD: score=${score.toFixed(3)}, below threshold`,
        { onnxScore: score, source: 'onnx' },
      );
    } catch (err: any) {
      this.logger.warn(`ONNX inference failed, falling back to ensemble: ${err.message}`);
      return this.analyzeWithEnsemble(featureSet, _window, pair, currentPrice);
    }
  }

  // ----------------------------------------------------------------
  // Statistical ensemble path (original)
  // ----------------------------------------------------------------

  private analyzeWithEnsemble(
    featureSet: FeatureSet,
    window: Candle[],
    pair: string,
    currentPrice: number,
  ): TradeSignal {
    // 2. Train weights from feature-return correlations
    this.trainWeights(featureSet);

    // 3. Compute ensemble scores
    const featureScore = this.computeFeatureScore(featureSet);
    const momentumScore = this.computeMomentumScore(window);
    const meanReversionScore = this.computeMeanReversionScore(window);

    // 4. Ensemble: weighted average of the three models
    const ensembleScore = (
      featureScore * 0.4 +
      momentumScore * 0.35 +
      meanReversionScore * 0.25
    );

    // 5. Agreement: boost strength when models agree, reduce when they disagree
    const signs = [
      Math.sign(featureScore),
      Math.sign(momentumScore),
      Math.sign(meanReversionScore),
    ];
    const agreementCount = signs.filter(s => s === Math.sign(ensembleScore)).length;
    const agreementBoost = agreementCount / 3; // 0.33, 0.67, or 1.0

    const rawStrength = Math.abs(ensembleScore) * agreementBoost;
    const strength = Math.max(0, Math.min(1, rawStrength));

    // 6. Threshold: require minimum conviction
    const SIGNAL_THRESHOLD = 0.15;

    this.logger.debug('ML ensemble scores', {
      pair,
      featureScore: featureScore.toFixed(4),
      momentumScore: momentumScore.toFixed(4),
      meanReversionScore: meanReversionScore.toFixed(4),
      ensembleScore: ensembleScore.toFixed(4),
      agreement: agreementCount,
      strength: strength.toFixed(4),
    });

    if (ensembleScore > SIGNAL_THRESHOLD && strength > 0.1) {
      return this.createSignal('BUY', strength, pair, currentPrice,
        `ML ensemble BUY: score=${ensembleScore.toFixed(3)}, agreement=${agreementCount}/3`,
        {
          ensembleScore,
          featureScore,
          momentumScore,
          meanReversionScore,
          agreement: agreementCount,
        },
      );
    }

    if (ensembleScore < -SIGNAL_THRESHOLD && strength > 0.1) {
      return this.createSignal('SELL', strength, pair, currentPrice,
        `ML ensemble SELL: score=${ensembleScore.toFixed(3)}, agreement=${agreementCount}/3`,
        {
          ensembleScore,
          featureScore,
          momentumScore,
          meanReversionScore,
          agreement: agreementCount,
        },
      );
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `ML ensemble HOLD: score=${ensembleScore.toFixed(3)}, below threshold`,
      { ensembleScore, featureScore, momentumScore, meanReversionScore },
    );
  }

  // ----------------------------------------------------------------
  // Model 1: Weighted Feature Scoring (logistic-regression style)
  // ----------------------------------------------------------------

  /**
   * Train weights by computing the Pearson correlation between each
   * feature column and the next-candle return.  This is a gradient-free
   * approach: high positive correlation -> positive weight, etc.
   */
  private trainWeights(featureSet: FeatureSet): void {
    const { features, labels } = featureSet;
    if (!labels || features.length < 30) {
      this.weights = new Array(features[0]?.length ?? 0).fill(0);
      return;
    }

    const numFeatures = features[0].length;
    const n = features.length;
    this.weights = new Array(numFeatures).fill(0);

    for (let f = 0; f < numFeatures; f++) {
      // Compute Pearson correlation between feature f and labels
      let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
      let count = 0;

      for (let i = 0; i < n; i++) {
        const x = features[i][f];
        const y = labels[i];
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumX2 += x * x;
        sumY2 += y * y;
        count++;
      }

      const denominator = Math.sqrt(
        (count * sumX2 - sumX * sumX) * (count * sumY2 - sumY * sumY),
      );

      if (denominator === 0) {
        this.weights[f] = 0;
      } else {
        const correlation = (count * sumXY - sumX * sumY) / denominator;
        // Clip to avoid extreme weights
        this.weights[f] = Math.max(-1, Math.min(1, correlation));
      }
    }
  }

  /**
   * Compute a score for the latest candle by taking the dot product
   * of the latest feature row and the learned weights, then applying
   * a tanh squash.
   */
  private computeFeatureScore(featureSet: FeatureSet): number {
    const { features } = featureSet;
    if (features.length === 0 || this.weights.length === 0) return 0;

    const latestRow = features[features.length - 1];
    let dotProduct = 0;
    for (let i = 0; i < latestRow.length; i++) {
      dotProduct += latestRow[i] * this.weights[i];
    }

    // Squash to [-1, 1] range
    return Math.tanh(dotProduct);
  }

  // ----------------------------------------------------------------
  // Model 2: Multi-Timeframe Momentum
  // ----------------------------------------------------------------

  /**
   * Compute momentum across multiple lookback windows.
   * Returns a value in [-1, 1]: positive = bullish momentum, negative = bearish.
   */
  private computeMomentumScore(candles: Candle[]): number {
    const closes = candles.map(c => c.close);
    const len = closes.length;
    const current = closes[len - 1];

    if (current === 0) return 0;

    // Multi-timeframe returns
    const windows = [5, 10, 20, 50];
    const windowWeights = [0.35, 0.30, 0.20, 0.15]; // more weight on shorter term
    let totalScore = 0;

    for (let w = 0; w < windows.length; w++) {
      const period = windows[w];
      if (len <= period) continue;

      const pastPrice = closes[len - 1 - period];
      if (pastPrice === 0) continue;
      const ret = (current - pastPrice) / pastPrice;

      // Check if momentum is accelerating or decelerating
      let acceleration = 0;
      if (len > period + 5) {
        const midPrice = closes[len - 1 - Math.floor(period / 2)];
        if (midPrice !== 0 && pastPrice !== 0) {
          const firstHalfRet = (midPrice - pastPrice) / pastPrice;
          const secondHalfRet = (current - midPrice) / midPrice;
          acceleration = secondHalfRet - firstHalfRet;
        }
      }

      // Combine return magnitude and acceleration
      const normalizedReturn = Math.tanh(ret * 10);
      const normalizedAccel = Math.tanh(acceleration * 20);
      const periodScore = normalizedReturn * 0.7 + normalizedAccel * 0.3;

      totalScore += periodScore * windowWeights[w];
    }

    // Also check EMA trend alignment
    const ema10 = ema(closes, 10);
    const ema30 = ema(closes, 30);
    const latestEma10 = lastValid(ema10);
    const latestEma30 = lastValid(ema30);

    if (!isNaN(latestEma10) && !isNaN(latestEma30) && latestEma30 !== 0) {
      const emaDiff = (latestEma10 - latestEma30) / latestEma30;
      totalScore += Math.tanh(emaDiff * 20) * 0.2;
    }

    return Math.max(-1, Math.min(1, totalScore));
  }

  // ----------------------------------------------------------------
  // Model 3: Mean Reversion
  // ----------------------------------------------------------------

  /**
   * Score how far price has deviated from its moving averages.
   * Large deviations suggest mean reversion; return is opposite to deviation.
   */
  private computeMeanReversionScore(candles: Candle[]): number {
    const closes = candles.map(c => c.close);
    const len = closes.length;
    const current = closes[len - 1];

    if (current === 0) return 0;

    // Distance from SMA 20
    const sma20 = sma(closes, 20);
    const latestSma20 = lastValid(sma20);

    // Distance from SMA 50
    const sma50 = sma(closes, 50);
    const latestSma50 = lastValid(sma50);

    // Bollinger Bands %B
    const bb = bollingerBands(closes, 20, 2);
    const latestPercentB = lastValid(bb.percentB);

    // RSI extremes
    const rsiValues = rsi(closes, 14);
    const latestRSI = lastValid(rsiValues);

    let reversionScore = 0;
    let componentCount = 0;

    // SMA20 deviation: if price is far above, expect reversion down (SELL signal)
    if (!isNaN(latestSma20) && latestSma20 !== 0) {
      const deviation20 = (current - latestSma20) / latestSma20;
      // Contrarian: positive deviation -> negative score
      reversionScore += -Math.tanh(deviation20 * 15) * 0.35;
      componentCount++;
    }

    // SMA50 deviation
    if (!isNaN(latestSma50) && latestSma50 !== 0) {
      const deviation50 = (current - latestSma50) / latestSma50;
      reversionScore += -Math.tanh(deviation50 * 10) * 0.25;
      componentCount++;
    }

    // Bollinger %B: > 1 = overbought -> sell, < 0 = oversold -> buy
    if (!isNaN(latestPercentB)) {
      const bbSignal = -(latestPercentB - 0.5) * 2; // map [0,1] -> [1,-1]
      reversionScore += bbSignal * 0.25;
      componentCount++;
    }

    // RSI: > 70 = overbought, < 30 = oversold
    if (!isNaN(latestRSI)) {
      const rsiSignal = -(latestRSI - 50) / 50; // map [0,100] -> [1,-1]
      reversionScore += rsiSignal * 0.15;
      componentCount++;
    }

    if (componentCount === 0) return 0;

    return Math.max(-1, Math.min(1, reversionScore));
  }
}
