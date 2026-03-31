import { getLogger } from '../utils/logger';
import type { NotificationRegistry } from './notification-registry';
import type { NotificationMessage } from './notification-interface';

export interface EscalationConfig {
  dedupeWindowMs: number;  // default 300000 (5 min)
  levels: {
    info: string[];      // channel names, e.g. ['telegram', 'discord', 'slack']
    warning: string[];   // e.g. ['telegram', 'discord', 'slack', 'dingtalk']
    critical: string[];  // e.g. ['telegram', 'discord', 'slack', 'dingtalk', 'email']
  };
}

const DEFAULT_CONFIG: EscalationConfig = {
  dedupeWindowMs: 300000, // 5 minutes
  levels: {
    info: ['telegram', 'discord', 'slack'],
    warning: ['telegram', 'discord', 'slack', 'dingtalk'],
    critical: ['telegram', 'discord', 'slack', 'dingtalk', 'email'],
  },
};

/**
 * Alert escalation engine.
 *
 * Routes notifications to channels based on severity and deduplicates
 * repeated alerts within a configurable time window.
 */
export class AlertEscalation {
  private recentAlerts: Map<string, number> = new Map(); // alertKey -> lastSentAt
  private config: EscalationConfig;
  private logger = getLogger();

  constructor(
    private registry: NotificationRegistry,
    config?: Partial<EscalationConfig>,
  ) {
    this.config = {
      dedupeWindowMs: config?.dedupeWindowMs ?? DEFAULT_CONFIG.dedupeWindowMs,
      levels: {
        info: config?.levels?.info ?? DEFAULT_CONFIG.levels.info,
        warning: config?.levels?.warning ?? DEFAULT_CONFIG.levels.warning,
        critical: config?.levels?.critical ?? DEFAULT_CONFIG.levels.critical,
      },
    };
  }

  /**
   * Escalate a notification message based on its severity.
   *
   * 1. Generate alertKey from message.type + message.title
   * 2. Check dedup: if same alertKey sent within dedupeWindowMs, skip
   * 3. Determine severity -> get channel list for that level
   * 4. Filter registry channels to only matching channel names
   * 5. Send to each matching channel
   * 6. Record alertKey + timestamp
   */
  async escalate(message: NotificationMessage): Promise<void> {
    const alertKey = `${message.type}:${message.title}`;
    const now = Date.now();

    // Dedup check
    const lastSent = this.recentAlerts.get(alertKey);
    if (lastSent !== undefined && (now - lastSent) < this.config.dedupeWindowMs) {
      this.logger.debug(`Alert deduplicated: ${alertKey}`);
      return;
    }

    // Determine severity and get target channel names
    const severity = message.severity || 'info';
    const targetChannelNames = this.config.levels[severity] || this.config.levels.info;

    // Filter registry channels to only those in the target list
    const allChannels = this.registry.getChannels();
    const matchingChannels = allChannels.filter(
      ch => ch.isConfigured() && targetChannelNames.includes(ch.name),
    );

    if (matchingChannels.length === 0) {
      this.logger.debug(`No matching channels for severity=${severity}, alertKey=${alertKey}`);
      return;
    }

    // Send to all matching channels
    const results = await Promise.allSettled(
      matchingChannels.map(ch => ch.send(message)),
    );

    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'rejected') {
        this.logger.error(
          `Escalation send failed [${matchingChannels[i].name}]: ${(results[i] as PromiseRejectedResult).reason}`,
        );
      }
    }

    // Record for dedup
    this.recentAlerts.set(alertKey, now);
  }

  /**
   * Send a recovery notification to all channels that received the original alert.
   * Removes the alert from the dedup map.
   */
  async sendRecovery(alertKey: string, message: string): Promise<void> {
    // Remove from dedup map
    this.recentAlerts.delete(alertKey);

    // Send recovery to all configured channels (critical level to reach everyone)
    const targetChannelNames = this.config.levels.critical;
    const allChannels = this.registry.getChannels();
    const matchingChannels = allChannels.filter(
      ch => ch.isConfigured() && targetChannelNames.includes(ch.name),
    );

    const recoveryMessage: NotificationMessage = {
      type: 'alert',
      title: `[RECOVERED] ${alertKey}`,
      body: message,
      severity: 'info',
    };

    const results = await Promise.allSettled(
      matchingChannels.map(ch => ch.send(recoveryMessage)),
    );

    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'rejected') {
        this.logger.error(
          `Recovery send failed [${matchingChannels[i].name}]: ${(results[i] as PromiseRejectedResult).reason}`,
        );
      }
    }
  }

  /**
   * Remove entries older than dedupeWindowMs from recentAlerts.
   */
  clearExpiredAlerts(): void {
    const now = Date.now();
    for (const [key, timestamp] of this.recentAlerts.entries()) {
      if ((now - timestamp) > this.config.dedupeWindowMs) {
        this.recentAlerts.delete(key);
      }
    }
  }

  /** Expose recentAlerts size for testing. */
  get alertCount(): number {
    return this.recentAlerts.size;
  }
}
