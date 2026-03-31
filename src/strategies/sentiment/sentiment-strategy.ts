import axios from 'axios';
import { BaseStrategy } from '../base-strategy';
import { Candle, TradeSignal } from '../../utils/types';
import { ema, rsi, lastValid } from '../../data/indicators';
import { getLogger } from '../../utils/logger';

/**
 * Fear & Greed Index response from alternative.me
 */
interface FearGreedResponse {
  data: Array<{
    value: string;
    value_classification: string;
    timestamp: string;
  }>;
}

/**
 * Cached Fear & Greed data
 */
interface CachedFNG {
  value: number;
  classification: string;
  fetchedAt: number;
}

/** Cache duration: 1 hour in milliseconds */
const CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * Sentiment Strategy
 *
 * Uses the Crypto Fear & Greed Index as a contrarian indicator:
 *   - Extreme Fear  (< 25): contrarian BUY  (crowd is fearful, potential bottom)
 *   - Extreme Greed (> 75): contrarian SELL (crowd is greedy, potential top)
 *   - Neutral (25-75): HOLD
 *
 * The signal is confirmed/filtered by price-action momentum from candle data
 * to avoid fighting strong trends purely on sentiment.
 */
export class SentimentStrategy extends BaseStrategy {
  name = 'sentiment';

  private logger = getLogger();
  private cache: CachedFNG | null = null;

  /** API endpoint for the Fear & Greed Index */
  private readonly fngUrl = 'https://api.alternative.me/fng/';

  getMinCandlesRequired(): number {
    return 30;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    try {
      if (candles.length < this.getMinCandlesRequired()) {
        return this.createSignal('HOLD', 0, pair, currentPrice,
          'Sentiment: insufficient candle data');
      }

      // Compute price-action momentum while we may or may not have FNG data
      const momentum = this.computeMomentum(candles);

      // Check cached FNG value (async fetch happens in background)
      const fng = this.getCachedFNG();

      if (fng === null) {
        // No cached data: trigger a background fetch and fall back to pure momentum
        this.fetchFearGreedIndex();
        return this.createMomentumOnlySignal(momentum, pair, currentPrice);
      }

      return this.computeSentimentSignal(fng, momentum, pair, currentPrice);
    } catch (error) {
      this.logger.error('SentimentStrategy.analyze error', {
        error: (error as Error).message,
        pair,
      });
      return this.createSignal('HOLD', 0, pair, currentPrice,
        `Sentiment: analysis error - ${(error as Error).message}`);
    }
  }

  // ----------------------------------------------------------------
  // Fear & Greed Index
  // ----------------------------------------------------------------

  /**
   * Return the cached FNG value if still valid, otherwise null.
   */
  private getCachedFNG(): CachedFNG | null {
    if (this.cache && (Date.now() - this.cache.fetchedAt) < CACHE_TTL_MS) {
      return this.cache;
    }

    // Cache expired or empty: trigger background refresh
    this.fetchFearGreedIndex();
    return this.cache; // might still be stale but usable, or null
  }

  /**
   * Fire-and-forget fetch of the Fear & Greed Index.
   * Updates the cache when data arrives.
   */
  private fetchFearGreedIndex(): void {
    axios
      .get<FearGreedResponse>(this.fngUrl, { timeout: 5000 })
      .then(response => {
        const data = response.data?.data?.[0];
        if (data) {
          const value = parseInt(data.value, 10);
          if (!isNaN(value)) {
            this.cache = {
              value,
              classification: data.value_classification,
              fetchedAt: Date.now(),
            };
            this.logger.info('Sentiment: Fear & Greed Index updated', {
              value,
              classification: data.value_classification,
            });
          }
        }
      })
      .catch(err => {
        this.logger.warn('Sentiment: failed to fetch Fear & Greed Index', {
          error: (err as Error).message,
        });
      });
  }

  // ----------------------------------------------------------------
  // Signal computation
  // ----------------------------------------------------------------

  /**
   * Combine the FNG index (contrarian) with price momentum (confirmation).
   */
  private computeSentimentSignal(
    fng: CachedFNG,
    momentum: number,
    pair: string,
    currentPrice: number,
  ): TradeSignal {
    const { value, classification } = fng;

    // Extreme Fear -> contrarian BUY
    if (value < 25) {
      // Strength proportional to how extreme the fear is: 0 = max fear = max strength
      const fearStrength = (25 - value) / 25; // [0, 1]

      // Confirm with momentum: if momentum is also recovering, boost; if deeply negative, reduce
      const momentumFactor = momentum > -0.3 ? 1.0 : 0.5;
      const strength = fearStrength * momentumFactor;

      const confirmed = momentum > 0 ? ' (momentum confirms)' : ' (waiting for momentum confirmation)';

      this.logger.info('Sentiment: extreme fear detected', { value, momentum: momentum.toFixed(3) });

      return this.createSignal('BUY', strength, pair, currentPrice,
        `Sentiment BUY: Fear & Greed=${value} (${classification}), strength=${strength.toFixed(2)}${confirmed}`,
        { fngValue: value, fngClassification: classification, momentum, confirmed: momentum > 0 },
      );
    }

    // Extreme Greed -> contrarian SELL
    if (value > 75) {
      const greedStrength = (value - 75) / 25; // [0, 1]

      // Confirm: if momentum is also fading, boost; if strongly positive, reduce
      const momentumFactor = momentum < 0.3 ? 1.0 : 0.5;
      const strength = greedStrength * momentumFactor;

      const confirmed = momentum < 0 ? ' (momentum confirms)' : ' (waiting for momentum confirmation)';

      this.logger.info('Sentiment: extreme greed detected', { value, momentum: momentum.toFixed(3) });

      return this.createSignal('SELL', strength, pair, currentPrice,
        `Sentiment SELL: Fear & Greed=${value} (${classification}), strength=${strength.toFixed(2)}${confirmed}`,
        { fngValue: value, fngClassification: classification, momentum, confirmed: momentum < 0 },
      );
    }

    // Neutral zone
    return this.createSignal('HOLD', 0, pair, currentPrice,
      `Sentiment HOLD: Fear & Greed=${value} (${classification}), neutral zone`,
      { fngValue: value, fngClassification: classification, momentum },
    );
  }

  /**
   * Fallback signal when FNG data is unavailable.
   * Uses only price momentum with reduced confidence.
   */
  private createMomentumOnlySignal(
    momentum: number,
    pair: string,
    currentPrice: number,
  ): TradeSignal {
    this.logger.debug('Sentiment: no FNG data, using momentum only', { momentum: momentum.toFixed(3) });

    // Require strong momentum in the absence of sentiment data
    const THRESHOLD = 0.4;
    const strength = Math.abs(momentum) * 0.5; // reduced confidence

    if (momentum > THRESHOLD) {
      return this.createSignal('BUY', strength, pair, currentPrice,
        `Sentiment (no FNG): momentum BUY, score=${momentum.toFixed(3)}`,
        { momentum, fngAvailable: false },
      );
    }

    if (momentum < -THRESHOLD) {
      return this.createSignal('SELL', strength, pair, currentPrice,
        `Sentiment (no FNG): momentum SELL, score=${momentum.toFixed(3)}`,
        { momentum, fngAvailable: false },
      );
    }

    return this.createSignal('HOLD', 0, pair, currentPrice,
      `Sentiment (no FNG): momentum neutral, score=${momentum.toFixed(3)}`,
      { momentum, fngAvailable: false },
    );
  }

  // ----------------------------------------------------------------
  // Price-Action Momentum
  // ----------------------------------------------------------------

  /**
   * Compute a momentum score in [-1, 1] from candle data.
   * Combines short-term EMA crossover, RSI, and price returns.
   */
  private computeMomentum(candles: Candle[]): number {
    const closes = candles.map(c => c.close);

    // EMA crossover
    const ema10 = ema(closes, 10);
    const ema25 = ema(closes, 25);
    const latestEma10 = lastValid(ema10);
    const latestEma25 = lastValid(ema25);

    let emaCrossScore = 0;
    if (!isNaN(latestEma10) && !isNaN(latestEma25) && latestEma25 !== 0) {
      emaCrossScore = Math.tanh(((latestEma10 - latestEma25) / latestEma25) * 20);
    }

    // RSI momentum
    const rsiValues = rsi(closes, 14);
    const latestRSI = lastValid(rsiValues);
    let rsiScore = 0;
    if (!isNaN(latestRSI)) {
      rsiScore = (latestRSI - 50) / 50; // [-1, 1]
    }

    // Short-term return
    const len = closes.length;
    let returnScore = 0;
    if (len >= 6 && closes[len - 6] !== 0) {
      const ret5 = (closes[len - 1] - closes[len - 6]) / closes[len - 6];
      returnScore = Math.tanh(ret5 * 15);
    }

    return emaCrossScore * 0.4 + rsiScore * 0.3 + returnScore * 0.3;
  }
}
