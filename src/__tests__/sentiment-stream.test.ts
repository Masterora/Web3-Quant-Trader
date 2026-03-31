import { describe, it, expect, beforeEach } from 'vitest';
import { LexiconScorer } from '../data/sentiment/lexicon-scorer';
import { SentimentStream, SentimentSample } from '../data/sentiment/sentiment-stream';
import { SocialSentimentFactor } from '../alpha/factors/social-sentiment-factor';
import { FactorCategory, FactorInput } from '../alpha/factor';

// ---- Helper ----

function makeFactorInput(overrides?: Partial<FactorInput>): FactorInput {
  const closes = overrides?.closes ?? new Array(20).fill(100);
  return {
    closes,
    highs: overrides?.highs ?? closes.map(c => c * 1.02),
    lows: overrides?.lows ?? closes.map(c => c * 0.98),
    volumes: overrides?.volumes ?? new Array(closes.length).fill(1000),
    currentPrice: overrides?.currentPrice ?? closes[closes.length - 1],
    timestamp: overrides?.timestamp ?? Date.now(),
  };
}

function makeSample(text: string, source: string = 'twitter', timestamp?: number): SentimentSample {
  return {
    text,
    source,
    timestamp: timestamp ?? Date.now(),
  };
}

// ======================================================================
// LexiconScorer Tests
// ======================================================================
describe('LexiconScorer', () => {
  let scorer: LexiconScorer;

  beforeEach(() => {
    scorer = new LexiconScorer();
  });

  it('scoreText: bullish words produce positive score', () => {
    const result = scorer.scoreText('BTC is going to the moon, very bullish rally incoming');
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(1);
    expect(result.matchedWords.length).toBeGreaterThan(0);
  });

  it('scoreText: bearish words produce negative score', () => {
    const result = scorer.scoreText('Market is going to crash, bearish dump incoming, total scam');
    expect(result.score).toBeLessThan(0);
    expect(result.score).toBeGreaterThanOrEqual(-1);
    expect(result.matchedWords.length).toBeGreaterThan(0);
  });

  it('scoreText: negation flips score', () => {
    // "not bullish" should flip the bullish score to negative
    const withoutNegation = scorer.scoreText('bullish');
    const withNegation = scorer.scoreText('not bullish');

    expect(withoutNegation.score).toBeGreaterThan(0);
    expect(withNegation.score).toBeLessThan(0);
  });

  it('scoreText: mixed text produces balanced score', () => {
    // Mix of bullish and bearish should be near zero
    const result = scorer.scoreText('bullish rally but also crash dump');
    expect(Math.abs(result.score)).toBeLessThan(0.5);
  });

  it('scoreText: empty text returns 0', () => {
    const result = scorer.scoreText('');
    expect(result.score).toBe(0);
    expect(result.magnitude).toBe(0);
    expect(result.wordCount).toBe(0);
    expect(result.matchedWords).toHaveLength(0);
  });

  it('scoreText: unknown words return 0', () => {
    const result = scorer.scoreText('the quick brown fox jumps over the lazy dog');
    expect(result.score).toBe(0);
    expect(result.matchedWords).toHaveLength(0);
  });

  it('scoreText: magnitude reflects match density', () => {
    // All sentiment words: high magnitude
    const dense = scorer.scoreText('bullish moon pump rally');
    // Mostly non-sentiment words with one sentiment word
    const sparse = scorer.scoreText('the quick brown bullish fox jumps over the lazy dog today');

    expect(dense.magnitude).toBeGreaterThan(sparse.magnitude);
  });

  it('addWord: adds custom word', () => {
    scorer.addWord('wagmi', 0.9, 'bullish');
    expect(scorer.hasWord('wagmi')).toBe(true);

    const result = scorer.scoreText('wagmi frens');
    expect(result.score).toBeGreaterThan(0);
    expect(result.matchedWords).toContain('wagmi');
  });

  it('removeWord: removes word', () => {
    expect(scorer.hasWord('moon')).toBe(true);
    const removed = scorer.removeWord('moon');
    expect(removed).toBe(true);
    expect(scorer.hasWord('moon')).toBe(false);

    // Removing again should return false
    expect(scorer.removeWord('moon')).toBe(false);
  });

  it('getLexiconSize: returns correct count', () => {
    const size = scorer.getLexiconSize();
    expect(size).toBeGreaterThanOrEqual(40);

    scorer.addWord('wagmi', 0.9, 'bullish');
    expect(scorer.getLexiconSize()).toBe(size + 1);
  });

  it('hasWord: case insensitive', () => {
    expect(scorer.hasWord('MOON')).toBe(true);
    expect(scorer.hasWord('Moon')).toBe(true);
    expect(scorer.hasWord('moon')).toBe(true);
    expect(scorer.hasWord('nonexistent')).toBe(false);
  });
});

// ======================================================================
// SentimentStream Tests
// ======================================================================
describe('SentimentStream', () => {
  let stream: SentimentStream;

  beforeEach(() => {
    stream = new SentimentStream({
      windowMs: 300_000,
      maxSamples: 10,
    });
  });

  it('addSample: scores and stores sample', () => {
    const result = stream.addSample(makeSample('BTC moon bullish'));
    expect(result.score).toBeGreaterThan(0);
    expect(stream.getSampleCount()).toBe(1);
  });

  it('addSample: respects maxSamples', () => {
    // Add 12 samples to a stream with maxSamples = 10
    for (let i = 0; i < 12; i++) {
      stream.addSample(makeSample(`sample ${i} bullish`));
    }
    expect(stream.getSampleCount()).toBe(10);
  });

  it('getSnapshot: aggregates correctly', () => {
    // Add several bullish samples
    for (let i = 0; i < 5; i++) {
      stream.addSample(makeSample('moon bullish pump'));
    }

    const snap = stream.getSnapshot();
    expect(snap.score).toBeGreaterThan(0);
    expect(snap.sampleCount).toBe(5);
  });

  it('getSnapshot: groups by source', () => {
    stream.addSample(makeSample('moon bullish', 'twitter'));
    stream.addSample(makeSample('moon bullish', 'twitter'));
    stream.addSample(makeSample('crash bearish', 'discord'));

    const snap = stream.getSnapshot();
    expect(snap.sources['twitter']).toBeDefined();
    expect(snap.sources['discord']).toBeDefined();
    expect(snap.sources['twitter'].count).toBe(2);
    expect(snap.sources['discord'].count).toBe(1);
    expect(snap.sources['twitter'].score).toBeGreaterThan(0);
    expect(snap.sources['discord'].score).toBeLessThan(0);
  });

  it('getSnapshot: filters by window', () => {
    const now = Date.now();

    // Add one sample within window, one outside
    stream.addSample(makeSample('bullish moon', 'twitter', now));
    stream.addSample(makeSample('crash bearish', 'twitter', now - 600_000)); // 10 min ago, outside 5 min window

    const snap = stream.getSnapshot();
    // Only the recent bullish sample should be in the window
    expect(snap.sampleCount).toBe(1);
    expect(snap.score).toBeGreaterThan(0);
  });

  it('getSnapshot: returns neutral for empty samples', () => {
    const snap = stream.getSnapshot();
    expect(snap.score).toBe(0);
    expect(snap.magnitude).toBe(0);
    expect(snap.sampleCount).toBe(0);
    expect(snap.sources).toEqual({});
  });

  it('takeSnapshot: stores snapshot in history', () => {
    stream.addSample(makeSample('bullish moon'));
    const snap = stream.takeSnapshot();

    const history = stream.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toEqual(snap);
  });

  it('getSamplesBySource: filters correctly', () => {
    stream.addSample(makeSample('bullish', 'twitter'));
    stream.addSample(makeSample('bearish', 'discord'));
    stream.addSample(makeSample('moon', 'twitter'));

    const twitterSamples = stream.getSamplesBySource('twitter');
    expect(twitterSamples).toHaveLength(2);

    const discordSamples = stream.getSamplesBySource('discord');
    expect(discordSamples).toHaveLength(1);

    const redditSamples = stream.getSamplesBySource('reddit');
    expect(redditSamples).toHaveLength(0);
  });

  it('start/stop: manages running state', () => {
    expect(stream.isRunning()).toBe(false);
    stream.start();
    expect(stream.isRunning()).toBe(true);
    stream.stop();
    expect(stream.isRunning()).toBe(false);
  });

  it('clear: empties everything', () => {
    stream.addSample(makeSample('bullish'));
    stream.takeSnapshot();

    expect(stream.getSampleCount()).toBe(1);
    expect(stream.getHistory()).toHaveLength(1);

    stream.clear();
    expect(stream.getSampleCount()).toBe(0);
    expect(stream.getHistory()).toHaveLength(0);
  });
});

// ======================================================================
// SocialSentimentFactor Tests
// ======================================================================
describe('SocialSentimentFactor', () => {
  it('compute: returns 0 without stream', () => {
    const factor = new SocialSentimentFactor();
    const data = makeFactorInput();
    expect(factor.compute(data)).toBe(0);
  });

  it('compute: returns 0 with insufficient samples', () => {
    const stream = new SentimentStream();
    // Add only 3 samples (threshold is 5)
    for (let i = 0; i < 3; i++) {
      stream.addSample(makeSample('bullish moon'));
    }

    const factor = new SocialSentimentFactor({ sentimentStream: stream });
    const data = makeFactorInput();
    expect(factor.compute(data)).toBe(0);
  });

  it('compute: returns positive for bullish sentiment', () => {
    const stream = new SentimentStream();
    for (let i = 0; i < 10; i++) {
      stream.addSample(makeSample('moon bullish pump rally surge'));
    }

    const factor = new SocialSentimentFactor({ sentimentStream: stream });
    const data = makeFactorInput();
    const result = factor.compute(data);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThanOrEqual(1);
  });

  it('compute: returns negative for bearish sentiment', () => {
    const stream = new SentimentStream();
    for (let i = 0; i < 10; i++) {
      stream.addSample(makeSample('crash dump bearish scam rekt'));
    }

    const factor = new SocialSentimentFactor({ sentimentStream: stream });
    const data = makeFactorInput();
    const result = factor.compute(data);
    expect(result).toBeLessThan(0);
    expect(result).toBeGreaterThanOrEqual(-1);
  });

  it('name and category are correct', () => {
    const factor = new SocialSentimentFactor();
    expect(factor.name).toBe('social_sentiment');
    expect(factor.category).toBe(FactorCategory.FUNDAMENTAL);
    expect(factor.version).toBe('1.0.0');
  });
});
