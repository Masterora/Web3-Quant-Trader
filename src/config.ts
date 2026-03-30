/**
 * Backward-compatible re-export from new config module.
 * All types and functions are now defined in src/config/
 */
export { loadConfig, getConfig, resetConfig } from './config/index';
export type {
  AppConfig,
  NetworkConfig,
  TradingPairConfig,
  MACrossoverConfig,
  RSIConfig,
  MACDConfig,
  BollingerConfig,
  GridConfig,
  CombinedStrategyEntry,
  CombinedConfig,
  StrategiesConfig,
  RiskManagementConfig,
  DataCollectionConfig,
  NotificationChannelConfig,
  NotificationsConfig,
  LoggingConfig,
  DashboardConfig,
} from './config/schema';
