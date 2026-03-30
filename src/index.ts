import dotenv from 'dotenv';
dotenv.config();

import { loadConfig } from './config';
import { initLogger, getLogger } from './utils/logger';
import { initDatabase, closeDatabase } from './data/database';
import { TradingEngine } from './engine/trading-engine';
import { Dashboard } from './web/dashboard';

/**
 * Web3 Quant Trader - Main Entry Point
 *
 * 一条命令启动:
 *   npm run dev          # 开发模式 (paper trading)
 *   npm run trade        # 实盘模式
 *   npm run paper        # 模拟模式
 *   npm run backtest     # 回测模式
 */

async function main(): Promise<void> {
  // 加载配置
  const config = loadConfig();

  // 初始化日志
  const logger = initLogger(config.logging.level, config.logging.file, config.logging.console);

  logger.info('╔══════════════════════════════════════════════════╗');
  logger.info('║       Web3 Quant Trader v1.0.0                  ║');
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

  // 创建交易引擎
  const engine = new TradingEngine();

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
    shutdown('uncaughtException').finally(() => process.exit(1));
  });
  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled rejection: ${reason}`);
  });

  // 启动Dashboard
  await dashboard.start();

  // 启动交易引擎
  await engine.start();

  logger.info('');
  logger.info(`Mode: ${config.mode.toUpperCase()}`);
  logger.info(`Dashboard: http://localhost:${config.dashboard.port}`);
  logger.info(`Active pairs: ${config.tradingPairs.filter(p => p.enabled).map(p => p.name).join(', ')}`);
  logger.info('');
  logger.info('Bot is running. Press Ctrl+C to stop.');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
