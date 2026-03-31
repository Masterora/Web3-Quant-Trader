/**
 * Multi-source sentiment aggregation stream.
 *
 * Ingests text samples from various sources (Twitter, Discord, Reddit, etc.),
 * scores them using LexiconScorer, and provides aggregate sentiment snapshots.
 */

import { LexiconScorer, ScoredText } from './lexicon-scorer';

export interface SentimentSnapshot {
  timestamp: number;
  score: number; // -1 to 1 aggregate
  magnitude: number; // 0 to 1, average magnitude
  sampleCount: number;
  sources: Record<string, { score: number; count: number }>;
}

export interface SentimentStreamConfig {
  windowMs?: number; // default 300000 (5 min)
  maxSamples?: number; // default 1000
  snapshotIntervalMs?: number; // default 60000 (1 min)
}

export interface SentimentSample {
  text: string;
  source: string; // 'twitter' | 'discord' | 'reddit' | 'custom'
  timestamp: number;
  score?: number; // pre-computed score (optional, filled after scoring)
}

export class SentimentStream {
  private samples: SentimentSample[] = [];
  private scorer: LexiconScorer;
  private config: Required<SentimentStreamConfig>;
  private snapshots: SentimentSnapshot[] = [];
  private running: boolean = false;

  constructor(config?: SentimentStreamConfig) {
    this.scorer = new LexiconScorer();
    this.config = {
      windowMs: config?.windowMs ?? 300_000,
      maxSamples: config?.maxSamples ?? 1000,
      snapshotIntervalMs: config?.snapshotIntervalMs ?? 60_000,
    };
  }

  start(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  isRunning(): boolean {
    return this.running;
  }

  /**
   * Ingest a text sample, score it, store it, and return the scored result.
   */
  addSample(sample: SentimentSample): ScoredText {
    const scored = this.scorer.scoreText(sample.text);

    // Store with the computed score
    const stored: SentimentSample = {
      ...sample,
      score: scored.score,
    };
    this.samples.push(stored);

    // Enforce maxSamples by evicting oldest
    while (this.samples.length > this.config.maxSamples) {
      this.samples.shift();
    }

    return scored;
  }

  /**
   * Get current aggregate sentiment.
   * Filters samples within the specified window (or default window).
   */
  getSnapshot(windowMs?: number): SentimentSnapshot {
    const window = windowMs ?? this.config.windowMs;
    const now = Date.now();
    const cutoff = now - window;

    const filtered = this.samples.filter(s => s.timestamp >= cutoff);

    if (filtered.length === 0) {
      return {
        timestamp: now,
        score: 0,
        magnitude: 0,
        sampleCount: 0,
        sources: {},
      };
    }

    // Aggregate scores and group by source
    let totalScore = 0;
    let totalMagnitude = 0;
    const sources: Record<string, { scoreSum: number; count: number }> = {};

    for (const sample of filtered) {
      const sampleScore = sample.score ?? 0;
      totalScore += sampleScore;

      // Re-score to get magnitude
      const scored = this.scorer.scoreText(sample.text);
      totalMagnitude += scored.magnitude;

      if (!sources[sample.source]) {
        sources[sample.source] = { scoreSum: 0, count: 0 };
      }
      sources[sample.source].scoreSum += sampleScore;
      sources[sample.source].count += 1;
    }

    const count = filtered.length;
    const avgScore = totalScore / count;
    const avgMagnitude = totalMagnitude / count;

    // Build sources summary with average score per source
    const sourceSummary: Record<string, { score: number; count: number }> = {};
    for (const [key, val] of Object.entries(sources)) {
      sourceSummary[key] = {
        score: val.count > 0 ? val.scoreSum / val.count : 0,
        count: val.count,
      };
    }

    return {
      timestamp: now,
      score: Math.max(-1, Math.min(1, avgScore)),
      magnitude: Math.max(0, Math.min(1, avgMagnitude)),
      sampleCount: count,
      sources: sourceSummary,
    };
  }

  /**
   * Get historical snapshots.
   */
  getHistory(): SentimentSnapshot[] {
    return [...this.snapshots];
  }

  /**
   * Take a snapshot of current state and store it.
   */
  takeSnapshot(): SentimentSnapshot {
    const snap = this.getSnapshot();
    this.snapshots.push(snap);
    return snap;
  }

  /**
   * Get samples filtered by source.
   */
  getSamplesBySource(source: string): SentimentSample[] {
    return this.samples.filter(s => s.source === source);
  }

  /**
   * Return the total number of stored samples.
   */
  getSampleCount(): number {
    return this.samples.length;
  }

  /**
   * Clear all samples and snapshots.
   */
  clear(): void {
    this.samples = [];
    this.snapshots = [];
  }
}
