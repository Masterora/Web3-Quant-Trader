import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import dotenv from 'dotenv';

dotenv.config();

// ---- Type Definitions ----

export interface NetworkConfig {
  enabled: boolean;
  chainId: number;
  rpcUrl: string;
  nativeCurrency: string;
  explorerUrl: string;
  gasMultiplier: number;
  maxGasPrice: number;
}

export interface TradingPairConfig {
  name: string;
  network: string;
  tokenA: string;
  tokenB: string;
  decimalsA: number;
  decimalsB: number;
  dex: string;
  poolFee?: number;
  routerAddress?: string;
  strategy: string;
  enabled: boolean;
  minTradeAmount: number;
  maxTradeAmount: number;
}

export interface MACrossoverConfig {
  shortPeriod: number;
  longPeriod: number;
  signalStrength: number;
  timeframe: string;
}

export interface RSIConfig {
  period: number;
  overbought: number;
  oversold: number;
  timeframe: string;
}

export interface MACDConfig {
  fastPeriod: number;
  slowPeriod: number;
  signalPeriod: number;
  timeframe: string;
}

export interface BollingerConfig {
  period: number;
  stdDev: number;
  timeframe: string;
}

export interface GridConfig {
  gridCount: number;
  upperPrice: number;
  lowerPrice: number;
  autoRange: boolean;
  autoRangePercent: number;
  timeframe: string;
}

export interface CombinedStrategyEntry {
  name: string;
  weight: number;
}

export interface CombinedConfig {
  strategies: CombinedStrategyEntry[];
  threshold: number;
  timeframe: string;
}

export interface StrategiesConfig {
  ma_crossover: MACrossoverConfig;
  rsi: RSIConfig;
  macd: MACDConfig;
  bollinger: BollingerConfig;
  grid: GridConfig;
  combined: CombinedConfig;
}

export interface RiskManagementConfig {
  maxPositionPercent: number;
  maxTotalExposure: number;
  stopLossPercent: number;
  takeProfitPercent: number;
  trailingStopPercent: number;
  maxDailyLoss: number;
  maxDrawdown: number;
  cooldownMinutes: number;
  maxTradesPerHour: number;
  slippageTolerance: number;
  emergencyStopLoss: number;
}

export interface DataCollectionConfig {
  candleIntervals: string[];
  maxCandlesPerPair: number;
  priceCheckInterval: number;
}

export interface NotificationChannelConfig {
  enabled: boolean;
  onTrade: boolean;
  onError: boolean;
  onDailyReport: boolean;
  dailyReportHour?: number;
}

export interface NotificationsConfig {
  telegram: NotificationChannelConfig;
  discord: NotificationChannelConfig;
}

export interface LoggingConfig {
  level: string;
  file: string;
  maxSize: string;
  maxFiles: number;
  console: boolean;
}

export interface DashboardConfig {
  enabled: boolean;
  port: number;
  refreshInterval: number;
}

export interface AppConfig {
  mode: 'live' | 'paper' | 'backtest';
  networks: Record<string, NetworkConfig>;
  tradingPairs: TradingPairConfig[];
  strategies: StrategiesConfig;
  riskManagement: RiskManagementConfig;
  dataCollection: DataCollectionConfig;
  notifications: NotificationsConfig;
  logging: LoggingConfig;
  dashboard: DashboardConfig;
}

// ---- Config Loader ----

function resolveEnvVars(value: string): string {
  return value.replace(/\$\{(\w+)\}/g, (_, key) => process.env[key] || '');
}

function resolveEnvRecursive(obj: any): any {
  if (typeof obj === 'string') {
    return resolveEnvVars(obj);
  }
  if (Array.isArray(obj)) {
    return obj.map(resolveEnvRecursive);
  }
  if (typeof obj === 'object' && obj !== null) {
    const result: any = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = resolveEnvRecursive(value);
    }
    return result;
  }
  return obj;
}

let _config: AppConfig | null = null;

export function loadConfig(configPath?: string): AppConfig {
  if (_config) return _config;

  const cfgPath = configPath || path.join(process.cwd(), 'config.yaml');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Configuration file not found: ${cfgPath}`);
  }

  const raw = fs.readFileSync(cfgPath, 'utf-8');
  const parsed = YAML.parse(raw);
  _config = resolveEnvRecursive(parsed) as AppConfig;

  // Override mode from CLI args
  const modeArg = process.argv.find(a => a.startsWith('--mode='));
  if (modeArg) {
    _config.mode = modeArg.split('=')[1] as AppConfig['mode'];
  }

  // Override mode from env
  if (process.env.TRADING_MODE) {
    _config.mode = process.env.TRADING_MODE as AppConfig['mode'];
  }

  return _config;
}

export function getConfig(): AppConfig {
  if (!_config) return loadConfig();
  return _config;
}
