import { WebSocket } from 'ws';
import type { INotificationChannel, NotificationMessage } from '../notifications/notification-interface';
import type { WsNotificationEvent } from '../shared/types';

/**
 * WebSocket notification channel - pushes notifications to all connected WS clients.
 */
export class WsNotificationChannel implements INotificationChannel {
  readonly name = 'websocket';
  private getClients: () => Set<WebSocket>;

  /**
   * @param getClients - Function that returns the current set of WS clients.
   */
  constructor(getClients: () => Set<WebSocket>) {
    this.getClients = getClients;
  }

  isConfigured(): boolean {
    return true;
  }

  async send(message: NotificationMessage): Promise<void> {
    const clients = this.getClients();
    if (clients.size === 0) return;

    const severityToLevel = (severity?: string): 'info' | 'warning' | 'error' => {
      switch (severity) {
        case 'critical': return 'error';
        case 'warning': return 'warning';
        default: return 'info';
      }
    };

    const event: WsNotificationEvent = {
      type: 'notification',
      title: message.title,
      message: message.body,
      level: severityToLevel(message.severity),
      timestamp: Date.now(),
    };

    const data = JSON.stringify(event);

    for (const ws of clients) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      } catch {
        // Client disconnected, ignore
      }
    }
  }
}
