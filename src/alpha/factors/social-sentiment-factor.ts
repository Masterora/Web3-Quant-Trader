/**
 * Social Sentiment alpha factor.
 *
 * Wraps a SentimentStream to produce an alpha signal in [-1, +1].
 * Returns 0 when no stream is provided or when sample count is insufficient.
 */

import { IAlphaFactor, FactorCategory, FactorInput } from '../factor';
import { SentimentStream } from '../../data/sentiment/sentiment-stream';

export class SocialSentimentFactor implements IAlphaFactor {
  readonly name = 'social_sentiment';
  readonly category = FactorCategory.FUNDAMENTAL;
  readonly version = '1.0.0';

  private sentimentStream: SentimentStream | null;

  constructor(deps?: { sentimentStream?: SentimentStream }) {
    this.sentimentStream = deps?.sentimentStream ?? null;
  }

  /**
   * Compute factor value from the current sentiment snapshot.
   *
   * Returns 0 if:
   *   - No sentiment stream is attached
   *   - Sample count is below the minimum threshold (5)
   *
   * Otherwise returns the aggregate sentiment score (already in [-1, 1]).
   */
  compute(_data: FactorInput): number {
    if (!this.sentimentStream) {
      return 0;
    }

    const snapshot = this.sentimentStream.getSnapshot();

    // Require a minimum number of samples before emitting a signal
    if (snapshot.sampleCount < 5) {
      return 0;
    }

    return snapshot.score;
  }
}
