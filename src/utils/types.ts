// ---- Common Types for the Trading System ----

export type Signal = 'BUY' | 'SELL' | 'HOLD';

export interface TradeSignal {
  signal: Signal;
  strength: number;       // 0~1, 信号强度
  strategy: string;       // 产生信号的策略名
  pair: string;           // 交易对名称
  price: number;          // 当前价格
  timestamp: number;
  reason: string;         // 信号原因描述
  metadata?: Record<string, any>;
}

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Position {
  id: string;
  pair: string;
  network: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  amount: number;
  valueUSD: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  stopLoss: number;
  takeProfit: number;
  trailingStop: number;
  highestPrice: number;   // 持仓期间最高价
  openedAt: number;
  strategy: string;
}

export interface Trade {
  id: string;
  pair: string;
  network: string;
  side: 'BUY' | 'SELL';
  price: number;
  amount: number;
  valueUSD: number;
  fee: number;
  feeToken: string;
  txHash: string;
  strategy: string;
  signal: TradeSignal;
  timestamp: number;
  status: 'pending' | 'confirmed' | 'failed';
  slippage?: number;
  gasUsed?: number;
  gasPrice?: number;
}

export interface PortfolioSnapshot {
  timestamp: number;
  totalValueUSD: number;
  cashUSD: number;
  positionsValueUSD: number;
  positions: Position[];
  dailyPnl: number;
  dailyPnlPercent: number;
  totalPnl: number;
  totalPnlPercent: number;
  maxDrawdown: number;
  winRate: number;
  totalTrades: number;
  sharpeRatio: number;
}

export interface OrderRequest {
  pair: string;
  network: string;
  side: 'BUY' | 'SELL';
  amount: number;
  maxSlippage: number;
  strategy: string;
  signal: TradeSignal;
}

export interface DexQuote {
  inputAmount: bigint;
  outputAmount: bigint;
  price: number;
  priceImpact: number;
  path: string[];
  fee: number;
}

export interface GridLevel {
  price: number;
  side: 'BUY' | 'SELL';
  amount: number;
  filled: boolean;
  orderId?: string;
}
