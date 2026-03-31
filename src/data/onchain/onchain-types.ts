/**
 * Types for onchain events: mempool transactions, whale swaps, and liquidations.
 */

export interface OnchainEvent {
  txHash: string;
  blockNumber?: number;
  timestamp: number;
  type: 'swap' | 'transfer' | 'liquidation' | 'approval' | 'unknown';
}

export interface WhaleSwapEvent extends OnchainEvent {
  type: 'swap';
  dex: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: number;
  amountOut: number;
  valueUSD: number;
  sender: string;
}

export interface LiquidationEvent extends OnchainEvent {
  type: 'liquidation';
  protocol: string; // 'aave_v3' | 'compound_v3' | ...
  collateralToken: string;
  debtToken: string;
  collateralAmount: number;
  debtAmount: number;
  liquidator: string;
  borrower: string;
  valueUSD: number;
}

export interface MempoolTransaction {
  hash: string;
  from: string;
  to: string;
  value: string;
  data: string;
  gasPrice: number;
  timestamp: number;
  classification: 'swap' | 'liquidation' | 'transfer' | 'approval' | 'unknown';
  estimatedValueUSD?: number;
}

export interface LiquidationPressure {
  token: string;
  pressure: number; // 0-1
  recentCount: number;
  totalValueUSD: number;
  windowMs: number;
}
