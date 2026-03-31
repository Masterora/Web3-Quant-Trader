/**
 * Discord webhook receiver for sentiment analysis.
 *
 * Provides a mock-friendly interface for receiving Discord messages.
 * In production, would receive messages via webhook.
 */

import { SentimentSample } from './sentiment-stream';

export interface DiscordMessage {
  id: string;
  content: string;
  author: string;
  channelId: string;
  timestamp: string;
}

export class DiscordSource {
  private webhookUrl: string;

  constructor(config?: { webhookUrl?: string }) {
    this.webhookUrl = config?.webhookUrl ?? '';
  }

  /**
   * Check if a webhook URL has been configured.
   */
  isConfigured(): boolean {
    return this.webhookUrl.length > 0;
  }

  /**
   * Convert a DiscordMessage to a SentimentSample.
   */
  toSample(msg: DiscordMessage): SentimentSample {
    return {
      text: msg.content,
      source: 'discord',
      timestamp: new Date(msg.timestamp).getTime() || Date.now(),
    };
  }

  /**
   * In production: would receive via webhook.
   * For now: returns empty array (meant to be overridden or mocked).
   */
  async fetchRecent(): Promise<DiscordMessage[]> {
    return [];
  }
}
