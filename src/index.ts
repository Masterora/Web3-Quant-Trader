import dotenv from 'dotenv';
dotenv.config();

import { loadConfig } from './config';
import { initLogger, getLogger } from './utils/logger';
import { initDatabase, closeDatabase } from './data/database';
import { setDatabaseInstance } from './data/database';
import { SqliteAdapter } from './data/db/sqlite-adapter';
import { TradingEngine } from './engine/trading-engine';
import { Dashboard } from './web/dashboard';
import { Container, TOKENS, EventBus } from './core';
import { StrategyRegistry } from './strategies/registry';
import { ExchangeRegistry } from './exchanges/registry';
import { NotificationRegistry } from './notifications/notification-registry';
import { TelegramChannel, DiscordChannel, SlackChannel, WebhookChannel } from './notifications/channels';
import { DingTalkChannel } from './notifications/channels/dingtalk-channel';
import { EmailChannel } from './notifications/channels/email-channel';
import { CrossChainArbStrategy } from './strategies/cross-chain-arb';
import { MLStrategy } from './strategies/ml';
import { SentimentStrategy } from './strategies/sentiment';
import { WhaleStrategy } from './strategies/onchain';
import { FundingRateArbStrategy } from './strategies/funding-rate-arb';
import { BinanceFuturesAdapter } from './exchanges/binance-futures-adapter';

// v5 modules
import { GracefulShutdown } from './process/lifecycle';
import { Heartbeat } from './process/heartbeat';
import { StateCheckpoint } from './process/state-checkpoint';
import { AdaptiveThrottle } from './engine/adaptive-throttle';
import { DegradedModeManager } from './engine/degraded-mode';
import { AlertEscalation } from './notifications/alert-escalation';
import { AccountManager } from './accounts/account-manager';
import { VaRCalculator } from './risk/var-calculator';
import { PortfolioAnalyticsCalculator } from './risk/portfolio-analytics';
import { FundingMonitor } from './risk/funding-monitor';
import { ReportGenerator } from './reports/report-generator';
import { ReportScheduler } from './reports/scheduler';
import { AuthManager } from './web/auth';
import { ApiKeyManager } from './web/api-keys';
import { TelegramBot } from './notifications/channels/telegram-bot';

/**
 * Web3 Quant Trader v5.0.0 - Main Entry Point
 */

async function main(): Promise<void> {
  // Load config
  const config = loadConfig();

  // Initialize logger
  const logger = initLogger(config.logging.level, config.logging.file, config.logging.console);

  logger.info('======================================================');
  logger.info('       Web3 Quant Trader v5.0.0                       ');
  logger.info('       Automated Cryptocurrency Trading Bot            ');
  logger.info('======================================================');
  logger.info('');

  // Check required config
  if (config.mode === 'live' && !process.env.PRIVATE_KEY) {
    logger.error('PRIVATE_KEY is required for live trading mode!');
    logger.error('Set PRIVATE_KEY in your .env file');
    process.exit(1);
  }

  if (config.mode === 'live') {
    logger.warn('LIVE TRADING MODE - Real funds will be used!');
    logger.warn('Starting in 10 seconds... Press Ctrl+C to cancel.');
    await new Promise(resolve => setTimeout(resolve, 10000));
  }

  // Initialize database
  await initDatabase();
  logger.info('Database initialized');

  // v3: Initialize SqliteAdapter with atomic persistence
  const dbAdapter = new SqliteAdapter('data/trader.db');
  await dbAdapter.initialize();
  setDatabaseInstance(dbAdapter);

  // ---- DI Container ----
  const container = new Container();
  container.register(TOKENS.Database, () => dbAdapter);

  // Event Bus
  const eventBus = new EventBus();
  container.register(TOKENS.EventBus, () => eventBus);

  // ---- v5: GracefulShutdown ----
  const gracefulShutdown = new GracefulShutdown();
  container.register(TOKENS.GracefulShutdown, () => gracefulShutdown);

  // ---- v5: Heartbeat + StateCheckpoint ----
  const heartbeat = new Heartbeat(
    () => { logger.error('Heartbeat stale! Main loop may be stuck.'); },
    { intervalMs: 10000, watchdogTimeout: 60000 },
  );
  heartbeat.start();
  container.register(TOKENS.Heartbeat, () => heartbeat);
  gracefulShutdown.register('heartbeat', () => { heartbeat.stop(); return Promise.resolve(); }, 5);

  const checkpoint = new StateCheckpoint(dbAdapter);
  container.register(TOKENS.StateCheckpoint, () => checkpoint);

  // ---- v5: AdaptiveThrottle + DegradedMode ----
  const adaptiveThrottle = new AdaptiveThrottle();
  const degradedMode = new DegradedModeManager();
  container.register(TOKENS.AdaptiveThrottle, () => adaptiveThrottle);
  container.register(TOKENS.DegradedMode, () => degradedMode);

  // ---- Strategy Registry ----
  const strategyRegistry = new StrategyRegistry();
  container.register(TOKENS.StrategyRegistry, () => strategyRegistry);

  // Register v2 strategies
  strategyRegistry.register('cross_chain_arb', () => new CrossChainArbStrategy());
  strategyRegistry.register('ml_ensemble', () => new MLStrategy());
  strategyRegistry.register('sentiment', () => new SentimentStrategy());
  strategyRegistry.register('whale_tracker', () => new WhaleStrategy());

  // Register v4 strategy
  strategyRegistry.register('funding_rate_arb', () => new FundingRateArbStrategy());

  logger.info(`Strategies registered: ${strategyRegistry.list().join(', ')}`);

  // ---- Exchange Registry ----
  const exchangeRegistry = new ExchangeRegistry();
  container.register(TOKENS.ExchangeRegistry, () => exchangeRegistry);

  // ---- Notification Registry ----
  const notificationRegistry = new NotificationRegistry();
  notificationRegistry.register(new TelegramChannel());
  notificationRegistry.register(new DiscordChannel());
  notificationRegistry.register(new SlackChannel());
  notificationRegistry.register(new WebhookChannel());
  notificationRegistry.register(new DingTalkChannel());
  notificationRegistry.register(new EmailChannel());
  container.register(TOKENS.NotificationRegistry, () => notificationRegistry);

  const configuredChannels = notificationRegistry.getChannels().filter(c => c.isConfigured());
  if (configuredChannels.length > 0) {
    logger.info(`Notification channels: ${configuredChannels.map(c => c.name).join(', ')}`);
  }

  // ---- v5: AlertEscalation ----
  const alertEscalation = new AlertEscalation(notificationRegistry);
  container.register(TOKENS.AlertEscalation, () => alertEscalation);

  // Wire EventBus -> AlertEscalation for trade and risk events
  eventBus.on('trade:executed', (payload: any) => {
    alertEscalation.escalate({
      type: 'trade',
      severity: 'info',
      title: `${payload.side} ${payload.pair}`,
      body: `Price: $${payload.price?.toFixed(4)} | Amount: ${payload.amount?.toFixed(6)} | Value: $${payload.valueUSD?.toFixed(2)} | Strategy: ${payload.strategy}`,
      metadata: payload,
    }).catch(() => { /* logged inside escalation */ });
  });

  eventBus.on('risk:alert', (payload: any) => {
    alertEscalation.escalate({
      type: 'alert',
      severity: 'warning',
      title: `Risk: ${payload.type}`,
      body: payload.message,
      metadata: payload,
    }).catch(() => { /* logged inside escalation */ });
  });

  // ---- v5: AccountManager ----
  const accountManager = new AccountManager();
  container.register(TOKENS.AccountManager, () => accountManager);

  // ---- v5: VaR + Portfolio Analytics + FundingMonitor ----
  const varCalculator = new VaRCalculator();
  const portfolioAnalytics = new PortfolioAnalyticsCalculator();
  const fundingMonitor = new FundingMonitor();
  container.register(TOKENS.VaRCalculator, () => varCalculator);
  container.register(TOKENS.PortfolioAnalytics, () => portfolioAnalytics);
  container.register(TOKENS.FundingMonitor, () => fundingMonitor);

  // ---- v5: Report Generator + Scheduler ----
  const reportGenerator = new ReportGenerator();
  const reportScheduler = new ReportScheduler();
  container.register(TOKENS.ReportGenerator, () => reportGenerator);
  container.register(TOKENS.ReportScheduler, () => reportScheduler);

  // ---- Create trading engine with v5 deps ----
  const engine = new TradingEngine({
    eventBus,
    strategyRegistry,
    db: dbAdapter,
    adaptiveThrottle,
    degradedMode,
    stateCheckpoint: checkpoint,
    heartbeat,
  });

  // Wire risk manager database: load persisted state
  const riskManager = engine.getRiskManager();
  riskManager.setDatabase(dbAdapter);
  await riskManager.loadState();
  logger.info('Risk manager state loaded from database');

  // Wire Notifier to use NotificationRegistry
  const notifier = engine.getNotifier();
  notifier.setNotificationRegistry(notificationRegistry);

  // ---- v5: AuthManager + ApiKeyManager ----
  const authManager = new AuthManager({ secret: process.env.JWT_SECRET || 'wqt-default-secret-change-me' });
  const apiKeyManager = new ApiKeyManager();
  container.register(TOKENS.AuthManager, () => authManager);
  container.register(TOKENS.ApiKeyManager, () => apiKeyManager);

  // ---- v5: TelegramBot ----
  if (process.env.TELEGRAM_BOT_TOKEN) {
    const telegramBot = new TelegramBot({
      botToken: process.env.TELEGRAM_BOT_TOKEN,
      authorizedChatIds: (process.env.TELEGRAM_CHAT_ID || '').split(',').filter(Boolean),
    });
    container.register(TOKENS.TelegramBot, () => telegramBot);
    telegramBot.start();
    logger.info('Telegram bot started');
    gracefulShutdown.register('telegram-bot', async () => { telegramBot.stop(); }, 15);
  }

  // Register Binance Futures adapter if configured
  if (process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET) {
    exchangeRegistry.registerUnified('binance_futures', (cfg) => new BinanceFuturesAdapter({
      apiKey: cfg.apiKey || process.env.BINANCE_API_KEY!,
      apiSecret: cfg.apiSecret || process.env.BINANCE_API_SECRET!,
      testnet: cfg.testnet ?? false,
    }));
    logger.info('Binance Futures adapter registered in ExchangeRegistry');
  }

  // Store config in container
  container.register(TOKENS.Config, () => config);

  // Create Dashboard
  const dashboard = new Dashboard(engine);

  // ---- v5: GracefulShutdown handlers ----
  gracefulShutdown.register('engine', async () => { await engine.stop(); }, 10);
  gracefulShutdown.register('dashboard', async () => { dashboard.stop(); }, 20);
  gracefulShutdown.register('report-scheduler', async () => { reportScheduler.stop(); }, 25);
  gracefulShutdown.register('risk-save', async () => { await riskManager.saveState(); logger.info('Risk state saved to database'); }, 30);
  gracefulShutdown.register('database', async () => { closeDatabase(); }, 40);

  // Install signal handlers
  gracefulShutdown.installSignalHandlers();

  // Start Dashboard
  await dashboard.start();

  // Start trading engine
  await engine.start();

  // Start report scheduler
  reportScheduler.start();

  logger.info('');
  logger.info(`Mode: ${config.mode.toUpperCase()}`);
  logger.info(`Dashboard: http://localhost:${config.dashboard.port}`);
  logger.info(`Active pairs: ${config.tradingPairs.filter(p => p.enabled).map(p => p.name).join(', ')}`);
  logger.info(`Strategies available: ${strategyRegistry.list().join(', ')}`);
  logger.info('');
  logger.info('Bot is running. Press Ctrl+C to stop.');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
