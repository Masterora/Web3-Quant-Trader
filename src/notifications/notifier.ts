import axios from 'axios';
import { getLogger } from '../utils/logger';
import { getConfig } from '../config';
import { Trade } from '../utils/types';
import type { NotificationRegistry } from './notification-registry';

/**
 * 通知服务 - 支持 Telegram 和 Discord
 *
 * @deprecated Prefer using NotificationRegistry directly for new code.
 * This class acts as a backward-compatible proxy: when a NotificationRegistry
 * is set via setNotificationRegistry(), sendTradeNotification() and sendAlert()
 * delegate to the registry. Otherwise, the legacy behavior is used.
 */
export class Notifier {
  private logger = getLogger();
  private registry: NotificationRegistry | null = null;

  /**
   * Set the NotificationRegistry to delegate to.
   * Once set, sendTradeNotification() and sendAlert() will use the registry.
   */
  setNotificationRegistry(registry: NotificationRegistry): void {
    this.registry = registry;
  }

  /**
   * 发送交易通知
   */
  async sendTradeNotification(trade: Trade): Promise<void> {
    // Delegate to NotificationRegistry if available
    if (this.registry) {
      await this.registry.notify({
        type: 'trade',
        title: `${trade.side === 'BUY' ? 'BUY' : 'SELL'} ${trade.pair}`,
        body: [
          `Price: $${trade.price.toFixed(4)}`,
          `Amount: ${trade.amount.toFixed(6)}`,
          `Value: $${trade.valueUSD.toFixed(2)}`,
          `Strategy: ${trade.strategy}`,
          `Reason: ${trade.signal.reason}`,
        ].join('\n'),
        severity: 'info',
        metadata: { tradeId: trade.id, pair: trade.pair, side: trade.side },
      });
      return;
    }

    // Legacy behavior
    const emoji = trade.side === 'BUY' ? '🟢 BUY' : '🔴 SELL';
    const message = [
      `${emoji} **${trade.pair}**`,
      `Price: $${trade.price.toFixed(4)}`,
      `Amount: ${trade.amount.toFixed(6)}`,
      `Value: $${trade.valueUSD.toFixed(2)}`,
      `Strategy: ${trade.strategy}`,
      `Reason: ${trade.signal.reason}`,
      trade.txHash ? `TX: ${trade.txHash.substring(0, 16)}...` : '',
    ].filter(Boolean).join('\n');

    await this.sendAll(message, 'trade');
  }

  /**
   * 发送告警通知
   */
  async sendAlert(message: string): Promise<void> {
    // Delegate to NotificationRegistry if available
    if (this.registry) {
      await this.registry.notify({
        type: 'alert',
        title: 'ALERT',
        body: message,
        severity: 'warning',
      });
      return;
    }

    // Legacy behavior
    const formatted = `⚠️ **ALERT**\n${message}`;
    await this.sendAll(formatted, 'error');
  }

  /**
   * 发送启动通知
   */
  async sendStartup(mode: string, pairs: string[]): Promise<void> {
    const message = [
      `🚀 **Trading Bot Started**`,
      `Mode: ${mode.toUpperCase()}`,
      `Pairs: ${pairs.join(', ')}`,
      `Time: ${new Date().toISOString()}`,
    ].join('\n');
    await this.sendAll(message, 'trade');
  }

  /**
   * 发送关闭通知
   */
  async sendShutdown(): Promise<void> {
    await this.sendAll('🛑 **Trading Bot Stopped**', 'trade');
  }

  /**
   * 发送每日报告
   */
  async sendDailyReport(report: string): Promise<void> {
    await this.sendAll(report, 'trade');
  }

  /**
   * 向所有启用的渠道发送消息
   */
  private async sendAll(message: string, type: 'trade' | 'error'): Promise<void> {
    const config = getConfig().notifications;

    const promises: Promise<void>[] = [];

    if (config.telegram.enabled) {
      if ((type === 'trade' && config.telegram.onTrade) || (type === 'error' && config.telegram.onError)) {
        promises.push(this.sendTelegram(message));
      }
    }

    if (config.discord.enabled) {
      if ((type === 'trade' && config.discord.onTrade) || (type === 'error' && config.discord.onError)) {
        promises.push(this.sendDiscord(message));
      }
    }

    await Promise.allSettled(promises);
  }

  /**
   * 发送 Telegram 消息
   */
  private async sendTelegram(message: string): Promise<void> {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!token || !chatId) {
      this.logger.debug('Telegram not configured, skipping notification');
      return;
    }

    try {
      await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: chatId,
        text: message,
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      }, { timeout: 10000 });

      this.logger.debug('Telegram notification sent');
    } catch (err) {
      this.logger.error(`Telegram notification failed: ${err}`);
    }
  }

  /**
   * 发送 Discord Webhook 消息
   */
  private async sendDiscord(message: string): Promise<void> {
    const webhookUrl = process.env.DISCORD_WEBHOOK_URL;

    if (!webhookUrl) {
      this.logger.debug('Discord not configured, skipping notification');
      return;
    }

    try {
      await axios.post(webhookUrl, {
        content: message,
      }, { timeout: 10000 });

      this.logger.debug('Discord notification sent');
    } catch (err) {
      this.logger.error(`Discord notification failed: ${err}`);
    }
  }
}
