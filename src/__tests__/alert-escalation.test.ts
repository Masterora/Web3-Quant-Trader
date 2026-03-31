import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { INotificationChannel, NotificationMessage } from '../notifications/notification-interface';
import { NotificationRegistry } from '../notifications/notification-registry';
import { AlertEscalation } from '../notifications/alert-escalation';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

function createMockChannel(name: string, configured: boolean = true): INotificationChannel {
  return {
    name,
    isConfigured: () => configured,
    send: vi.fn().mockResolvedValue(undefined),
  };
}

describe('AlertEscalation', () => {
  let registry: NotificationRegistry;
  let telegram: INotificationChannel;
  let discord: INotificationChannel;
  let slack: INotificationChannel;
  let dingtalk: INotificationChannel;
  let email: INotificationChannel;

  beforeEach(() => {
    registry = new NotificationRegistry();
    telegram = createMockChannel('telegram');
    discord = createMockChannel('discord');
    slack = createMockChannel('slack');
    dingtalk = createMockChannel('dingtalk');
    email = createMockChannel('email');

    registry.register(telegram);
    registry.register(discord);
    registry.register(slack);
    registry.register(dingtalk);
    registry.register(email);
  });

  describe('escalate', () => {
    it('sends to info-level channels for info severity', async () => {
      const escalation = new AlertEscalation(registry);
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Info Alert',
        body: 'This is informational',
        severity: 'info',
      };

      await escalation.escalate(message);

      // Info channels: telegram, discord, slack
      expect(telegram.send).toHaveBeenCalledWith(message);
      expect(discord.send).toHaveBeenCalledWith(message);
      expect(slack.send).toHaveBeenCalledWith(message);
      // Not dingtalk or email
      expect(dingtalk.send).not.toHaveBeenCalled();
      expect(email.send).not.toHaveBeenCalled();
    });

    it('sends to warning-level channels for warning severity', async () => {
      const escalation = new AlertEscalation(registry);
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Warning Alert',
        body: 'This is a warning',
        severity: 'warning',
      };

      await escalation.escalate(message);

      // Warning channels: telegram, discord, slack, dingtalk
      expect(telegram.send).toHaveBeenCalledWith(message);
      expect(discord.send).toHaveBeenCalledWith(message);
      expect(slack.send).toHaveBeenCalledWith(message);
      expect(dingtalk.send).toHaveBeenCalledWith(message);
      // Not email
      expect(email.send).not.toHaveBeenCalled();
    });

    it('sends to critical-level channels for critical severity', async () => {
      const escalation = new AlertEscalation(registry);
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Critical Alert',
        body: 'System is down',
        severity: 'critical',
      };

      await escalation.escalate(message);

      // Critical channels: telegram, discord, slack, dingtalk, email
      expect(telegram.send).toHaveBeenCalledWith(message);
      expect(discord.send).toHaveBeenCalledWith(message);
      expect(slack.send).toHaveBeenCalledWith(message);
      expect(dingtalk.send).toHaveBeenCalledWith(message);
      expect(email.send).toHaveBeenCalledWith(message);
    });

    it('defaults to info level when severity is not set', async () => {
      const escalation = new AlertEscalation(registry);
      const message: NotificationMessage = {
        type: 'alert',
        title: 'No Severity',
        body: 'No severity set',
      };

      await escalation.escalate(message);

      expect(telegram.send).toHaveBeenCalled();
      expect(discord.send).toHaveBeenCalled();
      expect(slack.send).toHaveBeenCalled();
      expect(dingtalk.send).not.toHaveBeenCalled();
      expect(email.send).not.toHaveBeenCalled();
    });

    it('skips unconfigured channels', async () => {
      const unconfiguredRegistry = new NotificationRegistry();
      const configuredTelegram = createMockChannel('telegram', true);
      const unconfiguredDiscord = createMockChannel('discord', false);
      unconfiguredRegistry.register(configuredTelegram);
      unconfiguredRegistry.register(unconfiguredDiscord);

      const escalation = new AlertEscalation(unconfiguredRegistry);
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Test',
        body: 'Test',
        severity: 'info',
      };

      await escalation.escalate(message);

      expect(configuredTelegram.send).toHaveBeenCalled();
      expect(unconfiguredDiscord.send).not.toHaveBeenCalled();
    });
  });

  describe('deduplication', () => {
    it('does not send the same alert within the dedup window', async () => {
      const escalation = new AlertEscalation(registry, { dedupeWindowMs: 60000 });
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Duplicate Alert',
        body: 'This should only send once',
        severity: 'info',
      };

      await escalation.escalate(message);
      expect(telegram.send).toHaveBeenCalledTimes(1);

      // Send the same alert again
      await escalation.escalate(message);
      // Should still be only 1 call (deduplicated)
      expect(telegram.send).toHaveBeenCalledTimes(1);
    });

    it('sends the same alert after the dedup window expires', async () => {
      const escalation = new AlertEscalation(registry, { dedupeWindowMs: 100 });
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Expiring Alert',
        body: 'Should send again after window',
        severity: 'info',
      };

      await escalation.escalate(message);
      expect(telegram.send).toHaveBeenCalledTimes(1);

      // Wait for dedup window to expire
      await new Promise(resolve => setTimeout(resolve, 150));

      await escalation.escalate(message);
      expect(telegram.send).toHaveBeenCalledTimes(2);
    });

    it('does not deduplicate different alerts', async () => {
      const escalation = new AlertEscalation(registry, { dedupeWindowMs: 60000 });
      const message1: NotificationMessage = {
        type: 'alert',
        title: 'Alert One',
        body: 'First alert',
        severity: 'info',
      };
      const message2: NotificationMessage = {
        type: 'alert',
        title: 'Alert Two',
        body: 'Second alert',
        severity: 'info',
      };

      await escalation.escalate(message1);
      await escalation.escalate(message2);

      // Both should have been sent
      expect(telegram.send).toHaveBeenCalledTimes(2);
    });
  });

  describe('sendRecovery', () => {
    it('removes the alert from the dedup map', async () => {
      const escalation = new AlertEscalation(registry, { dedupeWindowMs: 60000 });
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Recoverable Alert',
        body: 'Will recover',
        severity: 'info',
      };

      await escalation.escalate(message);
      expect(escalation.alertCount).toBe(1);

      await escalation.sendRecovery('alert:Recoverable Alert', 'System recovered');
      expect(escalation.alertCount).toBe(0);

      // Can now send the same alert again (no longer deduplicated)
      (telegram.send as any).mockClear();
      await escalation.escalate(message);
      expect(telegram.send).toHaveBeenCalledTimes(1);
    });

    it('sends recovery notification to critical-level channels', async () => {
      const escalation = new AlertEscalation(registry);

      await escalation.sendRecovery('alert:Test', 'All clear');

      // Recovery goes to critical channels (all of them)
      expect(telegram.send).toHaveBeenCalled();
      expect(discord.send).toHaveBeenCalled();
      expect(slack.send).toHaveBeenCalled();
      expect(dingtalk.send).toHaveBeenCalled();
      expect(email.send).toHaveBeenCalled();

      // Verify the recovery message format
      const sentMsg = (telegram.send as any).mock.calls[0][0] as NotificationMessage;
      expect(sentMsg.title).toContain('[RECOVERED]');
      expect(sentMsg.body).toBe('All clear');
    });
  });

  describe('clearExpiredAlerts', () => {
    it('removes entries older than dedupeWindowMs', async () => {
      const escalation = new AlertEscalation(registry, { dedupeWindowMs: 100 });
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Expiring',
        body: 'Will expire',
        severity: 'info',
      };

      await escalation.escalate(message);
      expect(escalation.alertCount).toBe(1);

      // Wait for the dedup window to expire
      await new Promise(resolve => setTimeout(resolve, 150));

      escalation.clearExpiredAlerts();
      expect(escalation.alertCount).toBe(0);
    });

    it('keeps entries that are still within the dedup window', async () => {
      const escalation = new AlertEscalation(registry, { dedupeWindowMs: 60000 });
      const message: NotificationMessage = {
        type: 'alert',
        title: 'Fresh',
        body: 'Still fresh',
        severity: 'info',
      };

      await escalation.escalate(message);
      expect(escalation.alertCount).toBe(1);

      escalation.clearExpiredAlerts();
      expect(escalation.alertCount).toBe(1); // Still within window
    });
  });

  describe('custom config', () => {
    it('respects custom channel mappings', async () => {
      const escalation = new AlertEscalation(registry, {
        levels: {
          info: ['telegram'],
          warning: ['telegram', 'discord'],
          critical: ['telegram', 'discord', 'email'],
        },
      });

      const message: NotificationMessage = {
        type: 'alert',
        title: 'Custom Config',
        body: 'Custom routing',
        severity: 'warning',
      };

      await escalation.escalate(message);

      expect(telegram.send).toHaveBeenCalled();
      expect(discord.send).toHaveBeenCalled();
      expect(slack.send).not.toHaveBeenCalled();
      expect(dingtalk.send).not.toHaveBeenCalled();
      expect(email.send).not.toHaveBeenCalled();
    });
  });
});
