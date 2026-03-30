/**
 * Pluggable notification channel interface.
 */
export interface NotificationMessage {
  type: 'trade' | 'alert' | 'report' | 'startup' | 'shutdown';
  title: string;
  body: string;
  severity?: 'info' | 'warning' | 'critical';
  metadata?: Record<string, any>;
}

export interface INotificationChannel {
  readonly name: string;
  isConfigured(): boolean;
  send(message: NotificationMessage): Promise<void>;
}
