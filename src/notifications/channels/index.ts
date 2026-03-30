import axios from 'axios';
import { getLogger } from '../../utils/logger';
import type { INotificationChannel, NotificationMessage } from '../notification-interface';

export class TelegramChannel implements INotificationChannel {
  readonly name = 'telegram';
  private logger = getLogger();
  private token = process.env.TELEGRAM_BOT_TOKEN || '';
  private chatId = process.env.TELEGRAM_CHAT_ID || '';

  isConfigured(): boolean {
    return Boolean(this.token && this.chatId);
  }

  async send(message: NotificationMessage): Promise<void> {
    if (!this.isConfigured()) return;
    try {
      await axios.post(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        chat_id: this.chatId,
        text: `${message.title}\n${message.body}`,
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      }, { timeout: 10000 });
    } catch (err) {
      this.logger.error(`Telegram send failed: ${err}`);
    }
  }
}

export class DiscordChannel implements INotificationChannel {
  readonly name = 'discord';
  private logger = getLogger();
  private webhookUrl = process.env.DISCORD_WEBHOOK_URL || '';

  isConfigured(): boolean {
    return Boolean(this.webhookUrl);
  }

  async send(message: NotificationMessage): Promise<void> {
    if (!this.isConfigured()) return;
    try {
      await axios.post(this.webhookUrl, {
        content: `**${message.title}**\n${message.body}`,
      }, { timeout: 10000 });
    } catch (err) {
      this.logger.error(`Discord send failed: ${err}`);
    }
  }
}

export class SlackChannel implements INotificationChannel {
  readonly name = 'slack';
  private logger = getLogger();
  private webhookUrl = process.env.SLACK_WEBHOOK_URL || '';

  isConfigured(): boolean {
    return Boolean(this.webhookUrl);
  }

  async send(message: NotificationMessage): Promise<void> {
    if (!this.isConfigured()) return;
    try {
      const emoji = message.severity === 'critical' ? ':rotating_light:' :
                     message.severity === 'warning' ? ':warning:' : ':information_source:';
      await axios.post(this.webhookUrl, {
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: `${emoji} ${message.title}` } },
          { type: 'section', text: { type: 'mrkdwn', text: message.body } },
        ],
      }, { timeout: 10000 });
    } catch (err) {
      this.logger.error(`Slack send failed: ${err}`);
    }
  }
}

export class WebhookChannel implements INotificationChannel {
  readonly name = 'webhook';
  private logger = getLogger();
  private url = process.env.NOTIFICATION_WEBHOOK_URL || '';

  isConfigured(): boolean {
    return Boolean(this.url);
  }

  async send(message: NotificationMessage): Promise<void> {
    if (!this.isConfigured()) return;
    try {
      await axios.post(this.url, {
        type: message.type,
        title: message.title,
        body: message.body,
        severity: message.severity || 'info',
        metadata: message.metadata || {},
        timestamp: Date.now(),
      }, { timeout: 10000 });
    } catch (err) {
      this.logger.error(`Webhook send failed: ${err}`);
    }
  }
}
