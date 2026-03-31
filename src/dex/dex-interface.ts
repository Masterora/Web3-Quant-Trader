import { ethers } from 'ethers';
import { DexQuote } from '../utils/types';
import {
  IUnifiedExchangeAdapter,
  ExchangeOrder,
  PlaceOrderRequest,
  OrderBookSnapshot,
} from '../exchanges/interfaces';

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

// ---------------------------------------------------------------------------
// DexExchangeAdapter: wraps IDexAdapter into IUnifiedExchangeAdapter
// ---------------------------------------------------------------------------

/**
 * A default token resolution table used by DexExchangeAdapter when
 * translating pair strings (e.g. "WETH/USDC") to token addresses.
 * Callers can supply their own map via the constructor.
 */
export interface TokenInfo {
  address: string;
  decimals: number;
}

/**
 * DexExchangeAdapter wraps any IDexAdapter (+ ethers.Provider) into the
 * IUnifiedExchangeAdapter interface so that strategies and the trading
 * engine can interact with on-chain DEXs through the unified API.
 */
export class DexExchangeAdapter implements IUnifiedExchangeAdapter {
  readonly type = 'dex' as const;

  get name(): string {
    return this.adapter.name;
  }

  constructor(
    private adapter: IDexAdapter,
    private provider: ethers.Provider,
    private signer?: ethers.Wallet,
    private tokenMap: Record<string, TokenInfo> = {},
  ) {}

  // ---------------------------------------------------------------------------
  // Capabilities
  // ---------------------------------------------------------------------------

  supportedOrderTypes(): ('MARKET' | 'LIMIT')[] {
    // DEXs typically only support market (immediate swap) orders
    return ['MARKET'];
  }

  supportsShort(): boolean {
    return false;
  }

  // ---------------------------------------------------------------------------
  // Price / OrderBook
  // ---------------------------------------------------------------------------

  async getPrice(pair: string): Promise<number> {
    const { tokenA, tokenB, decimalsA, decimalsB } = this.resolvePair(pair);
    return this.adapter.getPrice(tokenA, tokenB, decimalsA, decimalsB);
  }

  async getOrderBook(_pair: string, _depth?: number): Promise<OrderBookSnapshot> {
    // Most on-chain DEXs do not have a traditional order book
    throw new Error(`${this.adapter.name} DEX does not support order book queries`);
  }

  // ---------------------------------------------------------------------------
  // Order lifecycle
  // ---------------------------------------------------------------------------

  async placeOrder(request: PlaceOrderRequest): Promise<ExchangeOrder> {
    if (request.type === 'LIMIT') {
      throw new Error(`${this.adapter.name} DEX does not support LIMIT orders`);
    }

    const { tokenA, tokenB, decimalsA, decimalsB } = this.resolvePair(request.pair);

    // Determine tokenIn / tokenOut based on side
    const isBuy = request.side === 'BUY';
    const tokenIn = isBuy ? tokenB : tokenA;
    const tokenOut = isBuy ? tokenA : tokenB;
    const decimalsIn = isBuy ? decimalsB : decimalsA;
    const decimalsOut = isBuy ? decimalsA : decimalsB;

    // Convert the human-readable amount to BigInt
    const amountIn = ethers.parseUnits(request.amount.toString(), decimalsIn);

    // Get a quote for slippage calculation (use 1% default slippage)
    const quote = await this.adapter.getQuote(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut);
    const minAmountOut = (quote.outputAmount * 99n) / 100n; // 1% slippage tolerance

    const createdAt = Date.now();

    try {
      const txResponse = await this.adapter.swap(
        tokenIn,
        tokenOut,
        amountIn,
        minAmountOut,
      );

      const receipt = await txResponse.wait();

      return {
        id: `${this.adapter.name}-${txResponse.hash}`,
        exchange: this.adapter.name,
        pair: request.pair,
        side: request.side,
        type: 'MARKET',
        status: receipt && receipt.status === 1 ? 'filled' : 'failed',
        price: quote.price,
        amount: request.amount,
        filledAmount: request.amount,
        filledPrice: quote.price,
        fee: quote.fee,
        feeAsset: '',
        txHash: txResponse.hash,
        createdAt,
        updatedAt: Date.now(),
      };
    } catch (err: any) {
      return {
        id: `${this.adapter.name}-failed-${createdAt}`,
        exchange: this.adapter.name,
        pair: request.pair,
        side: request.side,
        type: 'MARKET',
        status: 'failed',
        price: 0,
        amount: request.amount,
        filledAmount: 0,
        filledPrice: 0,
        fee: 0,
        feeAsset: '',
        createdAt,
        updatedAt: Date.now(),
      };
    }
  }

  async getOrderStatus(_orderId: string): Promise<ExchangeOrder> {
    // DEX swaps are atomic transactions; once submitted they are either
    // included in a block (filled) or reverted (failed). There is no
    // persistent order to query.
    throw new Error(
      `${this.adapter.name} DEX does not support getOrderStatus - ` +
      'DEX swaps are atomic on-chain transactions',
    );
  }

  async cancelOrder(_orderId: string): Promise<void> {
    throw new Error(
      `${this.adapter.name} DEX does not support cancelOrder - ` +
      'DEX swaps are atomic on-chain transactions',
    );
  }

  // ---------------------------------------------------------------------------
  // Balances
  // ---------------------------------------------------------------------------

  async getBalances(): Promise<Map<string, { free: number; locked: number }>> {
    const result = new Map<string, { free: number; locked: number }>();

    for (const [symbol, info] of Object.entries(this.tokenMap)) {
      try {
        const address = this.signer?.address ?? await this.provider.resolveName('');
        if (!address) continue;

        const erc20 = new ethers.Contract(
          info.address,
          ['function balanceOf(address) view returns (uint256)'],
          this.provider,
        );
        const balance = await erc20.balanceOf(address);
        const free = parseFloat(ethers.formatUnits(balance, info.decimals));
        result.set(symbol, { free, locked: 0 });
      } catch {
        // Skip tokens that fail to query
      }
    }

    return result;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Resolve a pair string like "WETH/USDC" into token addresses and decimals.
   */
  private resolvePair(pair: string): {
    tokenA: string;
    tokenB: string;
    decimalsA: number;
    decimalsB: number;
  } {
    const parts = pair.includes('/') ? pair.split('/') : [pair.slice(0, pair.length / 2), pair.slice(pair.length / 2)];
    const symbolA = parts[0].toUpperCase();
    const symbolB = parts[1].toUpperCase();

    const infoA = this.tokenMap[symbolA];
    const infoB = this.tokenMap[symbolB];

    if (!infoA || !infoB) {
      throw new Error(
        `Cannot resolve pair "${pair}": missing token info for ${!infoA ? symbolA : symbolB}. ` +
        'Provide a tokenMap in the DexExchangeAdapter constructor.',
      );
    }

    return {
      tokenA: infoA.address,
      tokenB: infoB.address,
      decimalsA: infoA.decimals,
      decimalsB: infoB.decimals,
    };
  }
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
