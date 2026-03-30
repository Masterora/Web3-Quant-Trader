/**
 * Service tokens for the DI container.
 */
export const TOKENS = {
  Config:           Symbol('Config'),
  Logger:           Symbol('Logger'),
  Database:         Symbol('Database'),
  EventBus:         Symbol('EventBus'),
  PriceFeed:        Symbol('PriceFeed'),
  CandleCollector:  Symbol('CandleCollector'),
  OrderManager:     Symbol('OrderManager'),
  RiskManager:      Symbol('RiskManager'),
  PortfolioManager: Symbol('PortfolioManager'),
  Notifier:         Symbol('Notifier'),
  StrategyRegistry: Symbol('StrategyRegistry'),
  ExchangeRegistry: Symbol('ExchangeRegistry'),
} as const;
