import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationRegistry } from '../notifications/notification-registry';
import type { INotificationChannel, NotificationMessage } from '../notifications/notification-interface';

vi.mock('../utils/logger', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

function createMockChannel(name: string, configured: boolean): INotificationChannel {
  return {
    name,
    isConfigured: () => configured,
    send: vi.fn().mockResolvedValue(undefined),
  };
}

describe('NotificationRegistry', () => {
  let registry: NotificationRegistry;

  beforeEach(() => {
    registry = new NotificationRegistry();
  });

  it('registers channels', () => {
    registry.register(createMockChannel('telegram', true));
    registry.register(createMockChannel('discord', false));
    expect(registry.getChannels()).toHaveLength(2);
  });

  it('notify() calls only configured channels', async () => {
    const telegram = createMockChannel('telegram', true);
    const discord = createMockChannel('discord', false);
    registry.register(telegram);
    registry.register(discord);

    const msg: NotificationMessage = {
      type: 'trade',
      title: 'BUY ETH',
      body: 'Test trade',
    };
    await registry.notify(msg);

    expect(telegram.send).toHaveBeenCalledWith(msg);
    expect(discord.send).not.toHaveBeenCalled();
  });

  it('notify() handles channel errors gracefully', async () => {
    const failing: INotificationChannel = {
      name: 'failing',
      isConfigured: () => true,
      send: vi.fn().mockRejectedValue(new Error('network error')),
    };
    const working = createMockChannel('working', true);
    registry.register(failing);
    registry.register(working);

    const msg: NotificationMessage = { type: 'alert', title: 'Risk', body: 'Alert' };
    await registry.notify(msg);

    expect(failing.send).toHaveBeenCalled();
    expect(working.send).toHaveBeenCalled();
  });

  it('reset() clears all channels', () => {
    registry.register(createMockChannel('test', true));
    expect(registry.getChannels()).toHaveLength(1);
    registry.reset();
    expect(registry.getChannels()).toHaveLength(0);
  });

  it('notify() does nothing if no channels configured', async () => {
    registry.register(createMockChannel('unconfigured', false));
    const msg: NotificationMessage = { type: 'startup', title: 'Start', body: 'Starting' };
    await registry.notify(msg);
    // Should not throw
  });
});
