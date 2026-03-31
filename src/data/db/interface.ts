import type { Candle, Trade, Position, PortfolioSnapshot } from '../../utils/types';
import type { ExchangeOrder } from '../../exchanges/interfaces';

// ---- Auxiliary types used by the database layer ----

export interface RiskState {
  lastTradeTime: Record<string, number>;
  tradeCountPerHour: Record<string, number[]>;
  peakPortfolioValue: number;
}

export interface SignalRecord {
  pair: string;
  strategy: string;
  signal: string;
  strength: number;
  price: number;
  reason: string;
  timestamp: number;
  metadata?: any;
}

export interface DailyStats {
  date: string;
  totalValueUSD: number;
  pnl: number;
  pnlPercent: number;
  tradesCount: number;
  winningTrades: number;
  losingTrades: number;
  volumeUSD: number;
  maxDrawdown: number;
  feesUSD: number;
}

export interface GridOrder {
  id: string;
  pair: string;
  price: number;
  side: 'BUY' | 'SELL';
  amount: number;
  filled: boolean;
  createdAt: number;
  filledAt?: number;
}

// ---- Database interface ----

export interface IDatabase {
  // Lifecycle
  initialize(): Promise<void>;
  close(): void;

  // Candles
  insertCandle(pair: string, interval: string, candle: Candle): void;
  insertCandles(pair: string, interval: string, candles: Candle[]): void;
  getCandles(pair: string, interval: string, limit?: number, before?: number): Candle[];
  getLatestCandle(pair: string, interval: string): Candle | null;
  cleanOldCandles(pair: string, interval: string, maxCount: number): void;

  // Trades
  insertTrade(trade: Trade): void;
  updateTradeStatus(id: string, status: string, txHash?: string): void;
  getRecentTrades(limit?: number, pair?: string): Trade[];
  getTradesToday(): Trade[];

  // Positions
  upsertPosition(pos: Position): void;
  closePosition(id: string): void;
  getOpenPositions(): Position[];
  getPositionByPair(pair: string): Position | null;

  // Snapshots
  insertSnapshot(snap: PortfolioSnapshot): void;
  getLatestSnapshot(): PortfolioSnapshot | null;
  getSnapshots(limit?: number): PortfolioSnapshot[];

  // Signals
  insertSignal(signal: SignalRecord): void;
  getRecentSignals(limit?: number, pair?: string): SignalRecord[];

  // Daily stats
  upsertDailyStats(stats: DailyStats): void;
  getDailyStats(days?: number): DailyStats[];

  // Grid orders
  insertGridOrder(order: GridOrder): void;
  getGridOrders(pair: string): GridOrder[];
  updateGridOrder(id: string, updates: Partial<Pick<GridOrder, 'filled' | 'filledAt'>>): void;
  deleteGridOrders(pair: string): void;

  // Risk state
  saveRiskState(state: RiskState): void;
  loadRiskState(): RiskState | null;

  // Orders (v3 — unified exchange orders)
  insertOrder(order: ExchangeOrder): void;
  updateOrder(id: string, updates: Partial<ExchangeOrder>): void;
  getOrder(id: string): ExchangeOrder | null;
  getOrdersByStatus(statuses: string[]): ExchangeOrder[];

  // Transactions & persistence
  transaction(fn: () => void): void;
  saveToDisk(): void;
}
