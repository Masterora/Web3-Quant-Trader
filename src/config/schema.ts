import { z } from 'zod/v4';

// ---- Network Config ----
export const NetworkConfigSchema = z.object({
  enabled: z.boolean().default(false),
  chainId: z.number().int().positive(),
  rpcUrl: z.string().default(''),
  nativeCurrency: z.string(),
  explorerUrl: z.string().default(''),
  gasMultiplier: z.number().min(1).max(10).default(1.2),
  maxGasPrice: z.number().positive().default(100),
});

// ---- Trading Pair Config ----
export const TradingPairConfigSchema = z.object({
  name: z.string(),
  network: z.string(),
  tokenA: z.string(),
  tokenB: z.string(),
  decimalsA: z.number().int().min(0).max(36),
  decimalsB: z.number().int().min(0).max(36),
  dex: z.string(),
  poolFee: z.number().optional(),
  routerAddress: z.string().optional(),
  strategy: z.string(),
  enabled: z.boolean().default(true),
  minTradeAmount: z.number().positive().default(0.001),
  maxTradeAmount: z.number().positive().default(10),
});

// ---- Strategy Configs ----
export const MACrossoverConfigSchema = z.object({
  shortPeriod: z.number().int().positive().default(9),
  longPeriod: z.number().int().positive().default(21),
  signalStrength: z.number().min(0).max(1).default(0.6),
  timeframe: z.string().default('5m'),
});

export const RSIConfigSchema = z.object({
  period: z.number().int().positive().default(14),
  overbought: z.number().min(50).max(100).default(70),
  oversold: z.number().min(0).max(50).default(30),
  timeframe: z.string().default('5m'),
});

export const MACDConfigSchema = z.object({
  fastPeriod: z.number().int().positive().default(12),
  slowPeriod: z.number().int().positive().default(26),
  signalPeriod: z.number().int().positive().default(9),
  timeframe: z.string().default('5m'),
});

export const BollingerConfigSchema = z.object({
  period: z.number().int().positive().default(20),
  stdDev: z.number().positive().default(2),
  timeframe: z.string().default('5m'),
});

export const GridConfigSchema = z.object({
  gridCount: z.number().int().positive().default(10),
  upperPrice: z.number().min(0).default(0),       // 0 = auto-calculate from current price
  lowerPrice: z.number().min(0).default(0),       // 0 = auto-calculate from current price
  autoRange: z.boolean().default(true),
  autoRangePercent: z.number().positive().default(5),
  timeframe: z.string().default('15m'),
});

export const CombinedStrategyEntrySchema = z.object({
  name: z.string(),
  weight: z.number().min(0).max(1),
});

export const CombinedConfigSchema = z.object({
  strategies: z.array(CombinedStrategyEntrySchema).default([]),
  threshold: z.number().min(0).max(1).default(0.6),
  timeframe: z.string().default('5m'),
});

export const MLConfigSchema = z.object({
  modelPath: z.string().optional(),
  featureSubset: z.array(z.string()).optional(),
});

export const StrategiesConfigSchema = z.object({
  ma_crossover: MACrossoverConfigSchema.optional(),
  rsi: RSIConfigSchema.optional(),
  macd: MACDConfigSchema.optional(),
  bollinger: BollingerConfigSchema.optional(),
  grid: GridConfigSchema.optional(),
  combined: CombinedConfigSchema.optional(),
  ml: MLConfigSchema.optional(),
}).transform(val => ({
  ma_crossover: val.ma_crossover ?? { shortPeriod: 9, longPeriod: 21, signalStrength: 0.6, timeframe: '5m' },
  rsi: val.rsi ?? { period: 14, overbought: 70, oversold: 30, timeframe: '5m' },
  macd: val.macd ?? { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, timeframe: '5m' },
  bollinger: val.bollinger ?? { period: 20, stdDev: 2, timeframe: '5m' },
  grid: val.grid ?? { gridCount: 10, upperPrice: 0, lowerPrice: 0, autoRange: true, autoRangePercent: 5, timeframe: '15m' },
  combined: val.combined ?? { strategies: [], threshold: 0.6, timeframe: '5m' },
  ml: val.ml ?? {},
}));

// ---- Risk Management ----
export const RiskManagementConfigSchema = z.object({
  maxPositionPercent: z.number().min(0).max(100).default(30),
  maxTotalExposure: z.number().min(0).max(100).default(80),
  stopLossPercent: z.number().min(0).max(100).default(5),
  takeProfitPercent: z.number().min(0).max(1000).default(10),
  trailingStopPercent: z.number().min(0).max(100).default(3),
  maxDailyLoss: z.number().min(0).max(100).default(10),
  maxDrawdown: z.number().min(0).max(100).default(20),
  cooldownMinutes: z.number().min(0).default(5),
  maxTradesPerHour: z.number().int().positive().default(10),
  slippageTolerance: z.number().min(0).max(100).default(0.5),
  emergencyStopLoss: z.number().min(0).max(100).default(15),
});

// ---- Data Collection ----
export const DataCollectionConfigSchema = z.object({
  candleIntervals: z.array(z.string()).default(['1m', '5m', '15m', '1h', '4h']),
  maxCandlesPerPair: z.number().int().positive().default(5000),
  priceCheckInterval: z.number().positive().default(10),
});

// ---- Notifications ----
export const NotificationChannelConfigSchema = z.object({
  enabled: z.boolean().default(false),
  onTrade: z.boolean().default(true),
  onError: z.boolean().default(true),
  onDailyReport: z.boolean().default(false),
  dailyReportHour: z.number().int().min(0).max(23).optional(),
});

export const NotificationsConfigSchema = z.object({
  telegram: NotificationChannelConfigSchema.optional(),
  discord: NotificationChannelConfigSchema.optional(),
}).transform(val => ({
  telegram: val.telegram ?? { enabled: false, onTrade: true, onError: true, onDailyReport: false },
  discord: val.discord ?? { enabled: false, onTrade: true, onError: true, onDailyReport: false },
}));

// ---- Logging ----
export const LoggingConfigSchema = z.object({
  level: z.string().default('info'),
  file: z.string().default('logs/trader.log'),
  maxSize: z.string().default('10m'),
  maxFiles: z.number().int().positive().default(5),
  console: z.boolean().default(true),
});

// ---- Dashboard ----
export const DashboardConfigSchema = z.object({
  enabled: z.boolean().default(true),
  port: z.number().int().positive().default(3088),
  refreshInterval: z.number().positive().default(5),
});

// ---- Exchange Credentials Config ----
export const BinanceFuturesConfigSchema = z.object({
  apiKey: z.string(),
  apiSecret: z.string(),
  testnet: z.boolean().default(false),
  defaultLeverage: z.number().int().min(1).max(125).default(1),
});

export const OkxConfigSchema = z.object({
  apiKey: z.string(),
  apiSecret: z.string(),
  passphrase: z.string(),
  testnet: z.boolean().default(false),
});

export const ExchangesConfigSchema = z.object({
  binance_futures: BinanceFuturesConfigSchema.optional(),
  okx: OkxConfigSchema.optional(),
}).optional();

// ---- Root Config ----
export const AppConfigSchema = z.object({
  mode: z.enum(['live', 'paper', 'backtest']).default('paper'),
  networks: z.record(z.string(), NetworkConfigSchema).default({}),
  exchanges: ExchangesConfigSchema,
  tradingPairs: z.array(TradingPairConfigSchema).default([]),
  strategies: StrategiesConfigSchema.optional().transform(val => val ?? {
    ma_crossover: { shortPeriod: 9, longPeriod: 21, signalStrength: 0.6, timeframe: '5m' },
    rsi: { period: 14, overbought: 70, oversold: 30, timeframe: '5m' },
    macd: { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, timeframe: '5m' },
    bollinger: { period: 20, stdDev: 2, timeframe: '5m' },
    grid: { gridCount: 10, upperPrice: 4000, lowerPrice: 3000, autoRange: true, autoRangePercent: 5, timeframe: '15m' },
    combined: { strategies: [], threshold: 0.6, timeframe: '5m' },
    ml: {},
  }),
  riskManagement: RiskManagementConfigSchema.optional().transform(val => val ?? {
    maxPositionPercent: 30, maxTotalExposure: 80, stopLossPercent: 5, takeProfitPercent: 10,
    trailingStopPercent: 3, maxDailyLoss: 10, maxDrawdown: 20, cooldownMinutes: 5,
    maxTradesPerHour: 10, slippageTolerance: 0.5, emergencyStopLoss: 15,
  }),
  dataCollection: DataCollectionConfigSchema.optional().transform(val => val ?? {
    candleIntervals: ['1m', '5m', '15m', '1h', '4h'], maxCandlesPerPair: 5000, priceCheckInterval: 10,
  }),
  notifications: NotificationsConfigSchema.optional().transform(val => val ?? {
    telegram: { enabled: false, onTrade: true, onError: true, onDailyReport: false },
    discord: { enabled: false, onTrade: true, onError: true, onDailyReport: false },
  }),
  logging: LoggingConfigSchema.optional().transform(val => val ?? {
    level: 'info', file: 'logs/trader.log', maxSize: '10m', maxFiles: 5, console: true,
  }),
  dashboard: DashboardConfigSchema.optional().transform(val => val ?? {
    enabled: true, port: 3088, refreshInterval: 5,
  }),
});

// ---- Inferred Types ----
export type NetworkConfig = z.infer<typeof NetworkConfigSchema>;
export type TradingPairConfig = z.infer<typeof TradingPairConfigSchema>;
export type MACrossoverConfig = z.infer<typeof MACrossoverConfigSchema>;
export type RSIConfig = z.infer<typeof RSIConfigSchema>;
export type MACDConfig = z.infer<typeof MACDConfigSchema>;
export type BollingerConfig = z.infer<typeof BollingerConfigSchema>;
export type GridConfig = z.infer<typeof GridConfigSchema>;
export type CombinedStrategyEntry = z.infer<typeof CombinedStrategyEntrySchema>;
export type CombinedConfig = z.infer<typeof CombinedConfigSchema>;
export type MLConfig = z.infer<typeof MLConfigSchema>;
export type StrategiesConfig = z.output<typeof StrategiesConfigSchema>;
export type BinanceFuturesConfig = z.infer<typeof BinanceFuturesConfigSchema>;
export type OkxConfig = z.infer<typeof OkxConfigSchema>;
export type ExchangesConfig = z.infer<typeof ExchangesConfigSchema>;
export type RiskManagementConfig = z.infer<typeof RiskManagementConfigSchema>;
export type DataCollectionConfig = z.infer<typeof DataCollectionConfigSchema>;
export type NotificationChannelConfig = z.infer<typeof NotificationChannelConfigSchema>;
export type NotificationsConfig = z.output<typeof NotificationsConfigSchema>;
export type LoggingConfig = z.infer<typeof LoggingConfigSchema>;
export type DashboardConfig = z.infer<typeof DashboardConfigSchema>;
export type AppConfig = z.output<typeof AppConfigSchema>;
