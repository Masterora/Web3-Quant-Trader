import { getLogger } from '../utils/logger';
import type { INotificationChannel, NotificationMessage } from './notification-interface';

/**
 * Notification registry - manages pluggable notification channels.
 */
export class NotificationRegistry {
  private channels: INotificationChannel[] = [];
  private logger = getLogger();

  register(channel: INotificationChannel): void {
    this.channels.push(channel);
    this.logger.debug(`Notification channel registered: ${channel.name} (configured: ${channel.isConfigured()})`);
  }

  async notify(message: NotificationMessage): Promise<void> {
    const configured = this.channels.filter(c => c.isConfigured());
    if (configured.length === 0) return;

    const results = await Promise.allSettled(
      configured.map(c => c.send(message))
    );

    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'rejected') {
        this.logger.error(`Notification failed [${configured[i].name}]: ${(results[i] as PromiseRejectedResult).reason}`);
      }
    }
  }

  getChannels(): INotificationChannel[] {
    return this.channels;
  }

  reset(): void {
    this.channels = [];
  }
}
