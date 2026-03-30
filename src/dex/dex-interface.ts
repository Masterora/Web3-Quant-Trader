import { ethers } from 'ethers';
import { DexQuote } from '../utils/types';

/**
 * DEX 抽象接口 - 所有 DEX 适配器须实现此接口
 */
export interface IDexAdapter {
  name: string;
  network: string;

  /** 获取代币对价格 */
  getPrice(tokenA: string, tokenB: string, decimalsA: number, decimalsB: number): Promise<number>;

  /** 获取交易报价 */
  getQuote(
    tokenIn: string, tokenOut: string,
    amountIn: bigint,
    decimalsIn: number, decimalsOut: number,
  ): Promise<DexQuote>;

  /** 执行代币交换 */
  swap(
    tokenIn: string, tokenOut: string,
    amountIn: bigint,
    minAmountOut: bigint,
    deadline?: number,
  ): Promise<ethers.TransactionResponse>;

  /** 批准代币授权 */
  approve(token: string, amount: bigint): Promise<ethers.TransactionResponse | null>;

  /** 检查授权额度 */
  allowance(token: string): Promise<bigint>;
}

// ---- ERC20 ABI (minimal) ----
export const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
];

// ---- Uniswap V2 Router ABI (minimal) ----
export const UNISWAP_V2_ROUTER_ABI = [
  'function getAmountsOut(uint amountIn, address[] memory path) view returns (uint[] memory amounts)',
  'function getAmountsIn(uint amountOut, address[] memory path) view returns (uint[] memory amounts)',
  'function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) returns (uint[] memory amounts)',
  'function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) payable returns (uint[] memory amounts)',
  'function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) returns (uint[] memory amounts)',
  'function WETH() view returns (address)',
  'function factory() view returns (address)',
];

// ---- Uniswap V2 Factory ABI ----
export const UNISWAP_V2_FACTORY_ABI = [
  'function getPair(address tokenA, address tokenB) view returns (address pair)',
];

// ---- Uniswap V2 Pair ABI ----
export const UNISWAP_V2_PAIR_ABI = [
  'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
];

// ---- Uniswap V3 Router ABI ----
export const UNISWAP_V3_ROUTER_ABI = [
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)',
  'function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum)) external payable returns (uint256 amountOut)',
];

// ---- Uniswap V3 Quoter ABI ----
export const UNISWAP_V3_QUOTER_ABI = [
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) view returns (uint256 amountOut)',
  'function quoteExactInput(bytes memory path, uint256 amountIn) view returns (uint256 amountOut)',
];

// ---- Uniswap V3 Pool ABI ----
export const UNISWAP_V3_POOL_ABI = [
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function liquidity() view returns (uint128)',
];

// ---- Known Router Addresses ----
export const DEX_ROUTERS: Record<string, Record<string, string>> = {
  ethereum: {
    uniswap_v2: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
    uniswap_v3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
    uniswap_v3_quoter: '0xb27308f9F90D607463bb33eA1BeBb41C27CE5AB6',
    sushiswap: '0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F',
  },
  bsc: {
    pancakeswap: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
    pancakeswap_v3: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
  },
  arbitrum: {
    uniswap_v3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
    sushiswap: '0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506',
  },
  polygon: {
    quickswap: '0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff',
    uniswap_v3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
  },
  base: {
    uniswap_v3: '0x2626664c2603336E57B271c5C0b26F421741e481',
    aerodrome: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43',
  },
};
