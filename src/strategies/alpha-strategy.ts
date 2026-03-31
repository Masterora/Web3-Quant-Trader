import { BaseStrategy } from './base-strategy';
import type { TradeSignal, Candle } from '../utils/types';
import type { SignalAggregator } from '../alpha/signal-aggregator';
import type { FactorInput } from '../alpha/factor';

/**
 * Alpha Composite Strategy
 *
 * Wraps the multi-factor alpha framework (SignalAggregator + registered IAlphaFactors)
 * as an executable BaseStrategy.  Converts raw candle data into a FactorInput,
 * delegates to the aggregator, and maps the AggregateResult back to a TradeSignal.
 */
export class AlphaStrategy extends BaseStrategy {
  name = 'alpha_composite';

  private aggregator: SignalAggregator;
  private minCandles: number;

  /**
   * @param aggregator  A fully-configured SignalAggregator (factors already registered).
   * @param minCandles  Minimum candle count required for meaningful factor computation.
   *                    Defaults to 35 (enough for MACD 26+9).
   */
  constructor(aggregator: SignalAggregator, minCandles: number = 35) {
    super();
    this.aggregator = aggregator;
    this.minCandles = minCandles;
  }

  getMinCandlesRequired(): number {
    return this.minCandles;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    if (candles.length === 0) {
      return this.createSignal('HOLD', 0, pair, currentPrice, 'No candle data available');
    }

    // Convert Candle[] to FactorInput
    const factorInput: FactorInput = this.candlesToFactorInput(candles, currentPrice);

    // Delegate to the aggregator (which calls all registered factors internally)
    const result = this.aggregator.aggregate(factorInput);

    // Build a human-readable reason from the factor results
    const factorSummary = result.factors
      .map(f => `${f.name}=${f.value.toFixed(2)}`)
      .join(', ');

    const reason = factorSummary.length > 0
      ? `Alpha composite ${result.signal} (strength=${result.strength.toFixed(2)}): [${factorSummary}]`
      : `Alpha composite: no factors registered`;

    return this.createSignal(
      result.signal,
      result.strength,
      pair,
      currentPrice,
      reason,
      { factors: result.factors },
    );
  }

  /**
   * Convert an array of Candle objects into the FactorInput shape
   * expected by the SignalAggregator / IAlphaFactor.compute().
   */
  private candlesToFactorInput(candles: Candle[], currentPrice: number): FactorInput {
    return {
      closes: candles.map(c => c.close),
      highs: candles.map(c => c.high),
      lows: candles.map(c => c.low),
      volumes: candles.map(c => c.volume),
      currentPrice,
      timestamp: Date.now(),
    };
  }
}
