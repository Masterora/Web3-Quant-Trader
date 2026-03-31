import axios from 'axios';
import { getLogger } from '../../utils/logger';
import type { INotificationChannel, NotificationMessage } from '../notification-interface';

/**
 * DingTalk robot webhook notification channel.
 *
 * Sends markdown-formatted messages via DingTalk custom robot API.
 * Requires DINGTALK_WEBHOOK_URL environment variable to be set.
 */
export class DingTalkChannel implements INotificationChannel {
  readonly name = 'dingtalk';
  private logger = getLogger();
  private webhookUrl = process.env.DINGTALK_WEBHOOK_URL || '';

  isConfigured(): boolean {
    return Boolean(this.webhookUrl);
  }

  async send(message: NotificationMessage): Promise<void> {
    if (!this.isConfigured()) return;

    const severityEmoji = message.severity === 'critical' ? '🔴'
      : message.severity === 'warning' ? '🟡'
      : '🟢';

    try {
      await axios.post(this.webhookUrl, {
        msgtype: 'markdown',
        markdown: {
          title: `${severityEmoji} ${message.title}`,
          text: `## ${severityEmoji} ${message.title}\n\n${message.body}`,
        },
      }, { timeout: 10000 });
    } catch (err) {
      this.logger.error(`DingTalk send failed: ${err}`);
    }
  }
}
