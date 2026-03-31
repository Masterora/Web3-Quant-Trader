/**
 * Service tokens for the DI container.
 */
export const TOKENS = {
  Config:              Symbol('Config'),
  Logger:              Symbol('Logger'),
  Database:            Symbol('Database'),
  EventBus:            Symbol('EventBus'),
  PriceFeed:           Symbol('PriceFeed'),
  CandleCollector:     Symbol('CandleCollector'),
  OrderManager:        Symbol('OrderManager'),
  RiskManager:         Symbol('RiskManager'),
  PortfolioManager:    Symbol('PortfolioManager'),
  Notifier:            Symbol('Notifier'),
  StrategyRegistry:    Symbol('StrategyRegistry'),
  ExchangeRegistry:    Symbol('ExchangeRegistry'),

  // v5 tokens
  AccountManager:      Symbol('AccountManager'),
  AlertEscalation:     Symbol('AlertEscalation'),
  AuthManager:         Symbol('AuthManager'),
  ApiKeyManager:       Symbol('ApiKeyManager'),
  VaRCalculator:       Symbol('VaRCalculator'),
  PortfolioAnalytics:  Symbol('PortfolioAnalytics'),
  FundingMonitor:      Symbol('FundingMonitor'),
  ReportGenerator:     Symbol('ReportGenerator'),
  ReportScheduler:     Symbol('ReportScheduler'),
  Heartbeat:           Symbol('Heartbeat'),
  StateCheckpoint:     Symbol('StateCheckpoint'),
  AdaptiveThrottle:    Symbol('AdaptiveThrottle'),
  DegradedMode:        Symbol('DegradedMode'),
  GracefulShutdown:    Symbol('GracefulShutdown'),
  TelegramBot:         Symbol('TelegramBot'),
  NotificationRegistry: Symbol('NotificationRegistry'),
} as const;
