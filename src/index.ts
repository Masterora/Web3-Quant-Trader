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
import { CrossChainArbStrategy } from './strategies/cross-chain-arb';
import { MLStrategy } from './strategies/ml';
import { SentimentStrategy } from './strategies/sentiment';
import { WhaleStrategy } from './strategies/onchain';
import { BinanceFuturesAdapter } from './exchanges/binance-futures-adapter';

/**
 * Web3 Quant Trader v4.0.0 - Main Entry Point
 */

async function main(): Promise<void> {
  // 加载配置
  const config = loadConfig();

  // 初始化日志
  const logger = initLogger(config.logging.level, config.logging.file, config.logging.console);

  logger.info('╔══════════════════════════════════════════════════╗');
  logger.info('║       Web3 Quant Trader v2.0.0                  ║');
  logger.info('║       Automated Cryptocurrency Trading Bot      ║');
  logger.info('╚══════════════════════════════════════════════════╝');
  logger.info('');

  // 检查必要配置
  if (config.mode === 'live' && !process.env.PRIVATE_KEY) {
    logger.error('PRIVATE_KEY is required for live trading mode!');
    logger.error('Set PRIVATE_KEY in your .env file');
    process.exit(1);
  }

  if (config.mode === 'live') {
    logger.warn('⚠️  LIVE TRADING MODE - Real funds will be used!');
    logger.warn('⚠️  Starting in 10 seconds... Press Ctrl+C to cancel.');
    await new Promise(resolve => setTimeout(resolve, 10000));
  }

  // 初始化数据库
  await initDatabase();
  logger.info('Database initialized');

  // v3: Initialize SqliteAdapter with atomic persistence
  const dbAdapter = new SqliteAdapter('data/trader.db');
  await dbAdapter.initialize();
  setDatabaseInstance(dbAdapter);

  // ---- v2: Initialize core modules ----

  // DI Container
  const container = new Container();

  // Register database adapter
  container.register(TOKENS.Database, () => dbAdapter);

  // Event Bus
  const eventBus = new EventBus();
  container.register(TOKENS.EventBus, () => eventBus);

  // Strategy Registry - register all built-in + v2 strategies
  const strategyRegistry = new StrategyRegistry();
  container.register(TOKENS.StrategyRegistry, () => strategyRegistry);

  // Register v2 strategies (new in v2.0.0)
  strategyRegistry.register('cross_chain_arb', () => new CrossChainArbStrategy());
  strategyRegistry.register('ml_ensemble', () => new MLStrategy());
  strategyRegistry.register('sentiment', () => new SentimentStrategy());
  strategyRegistry.register('whale_tracker', () => new WhaleStrategy());

  logger.info(`v2 strategies registered: ${strategyRegistry.list().join(', ')}`);

  // Exchange Registry
  const exchangeRegistry = new ExchangeRegistry();
  container.register(TOKENS.ExchangeRegistry, () => exchangeRegistry);

  // Notification Registry - register all channels
  const notificationRegistry = new NotificationRegistry();
  notificationRegistry.register(new TelegramChannel());
  notificationRegistry.register(new DiscordChannel());
  notificationRegistry.register(new SlackChannel());
  notificationRegistry.register(new WebhookChannel());

  const configuredChannels = notificationRegistry.getChannels().filter(c => c.isConfigured());
  if (configuredChannels.length > 0) {
    logger.info(`Notification channels: ${configuredChannels.map(c => c.name).join(', ')}`);
  }

  // Wire EventBus -> NotificationRegistry for trade events
  eventBus.on('trade:executed', (payload: any) => {
    notificationRegistry.notify({
      type: 'trade',
      title: `${payload.side} ${payload.pair}`,
      body: `Price: $${payload.price?.toFixed(4)} | Amount: ${payload.amount?.toFixed(6)} | Value: $${payload.valueUSD?.toFixed(2)} | Strategy: ${payload.strategy}`,
      severity: 'info',
      metadata: payload,
    }).catch(() => { /* logged inside registry */ });
  });

  eventBus.on('risk:alert', (payload: any) => {
    notificationRegistry.notify({
      type: 'alert',
      title: `Risk Alert: ${payload.type}`,
      body: payload.message,
      severity: 'warning',
      metadata: payload,
    }).catch(() => { /* logged inside registry */ });
  });

  // ---- Create trading engine with v2+ deps ----
  const engine = new TradingEngine({ eventBus, strategyRegistry, db: dbAdapter });

  // Wire risk manager database: load persisted state
  const riskManager = engine.getRiskManager();
  riskManager.setDatabase(dbAdapter);
  await riskManager.loadState();
  logger.info('Risk manager state loaded from database');

  // Wire Notifier to use NotificationRegistry
  const notifier = engine.getNotifier();
  notifier.setNotificationRegistry(notificationRegistry);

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

  // 创建Dashboard
  const dashboard = new Dashboard(engine);

  // 优雅关闭处理
  let isShuttingDown = false;
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info(`\nReceived ${signal}, shutting down gracefully...`);

    try {
      await engine.stop();
      dashboard.stop();

      // Persist risk state before closing database
      await riskManager.saveState();
      logger.info('Risk state saved to database');

      closeDatabase();
      logger.info('Shutdown complete. Goodbye!');
    } catch (err) {
      logger.error(`Shutdown error: ${err}`);
    }

    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    logger.error(`Uncaught exception: ${err.stack || err}`);
    eventBus.emitSync('system:error', { source: 'uncaughtException', message: String(err) });
    shutdown('uncaughtException').finally(() => process.exit(1));
  });
  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled rejection: ${reason}`);
    eventBus.emitSync('system:error', { source: 'unhandledRejection', message: String(reason) });
  });

  // 启动Dashboard
  await dashboard.start();

  // 启动交易引擎
  await engine.start();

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
