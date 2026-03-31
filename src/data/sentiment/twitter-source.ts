/**
 * Twitter API v2 source for sentiment analysis.
 *
 * Provides a mock-friendly interface for fetching recent tweets.
 * In production, would call the Twitter API v2 search/recent endpoint.
 */

import { SentimentSample } from './sentiment-stream';

export interface TwitterConfig {
  bearerToken?: string;
  searchQuery?: string;
  maxResults?: number;
}

export interface Tweet {
  id: string;
  text: string;
  authorId: string;
  createdAt: string;
  metrics?: { likeCount: number; retweetCount: number; replyCount: number };
}

export class TwitterSource {
  private config: TwitterConfig;

  constructor(config?: TwitterConfig) {
    this.config = {
      bearerToken: config?.bearerToken ?? '',
      searchQuery: config?.searchQuery ?? 'crypto OR bitcoin OR ethereum',
      maxResults: config?.maxResults ?? 100,
    };
  }

  /**
   * Check if a bearer token has been configured.
   */
  isConfigured(): boolean {
    return this.config.bearerToken!.length > 0;
  }

  /**
   * Return the current search query.
   */
  getSearchQuery(): string {
    return this.config.searchQuery!;
  }

  /**
   * Return the max results setting.
   */
  getMaxResults(): number {
    return this.config.maxResults!;
  }

  /**
   * Convert a Tweet object to a SentimentSample.
   */
  toSample(tweet: Tweet): SentimentSample {
    return {
      text: tweet.text,
      source: 'twitter',
      timestamp: new Date(tweet.createdAt).getTime() || Date.now(),
    };
  }

  /**
   * In production: would call Twitter API v2 search/recent.
   * For now: returns empty array (meant to be overridden or mocked).
   */
  async fetchRecent(): Promise<Tweet[]> {
    return [];
  }
}
