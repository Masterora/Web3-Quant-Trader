import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { DexQuote } from '../utils/types';
import {
  IDexAdapter,
  ERC20_ABI,
  UNISWAP_V3_ROUTER_ABI,
  UNISWAP_V3_QUOTER_ABI,
  UNISWAP_V3_POOL_ABI,
  DEX_ROUTERS,
} from './dex-interface';

/**
 * Uniswap V3 适配器
 */
export class UniswapV3Adapter implements IDexAdapter {
  name: string;
  network: string;
  private provider: ethers.Provider;
  private signer: ethers.Wallet;
  private router: ethers.Contract;
  private quoter: ethers.Contract;
  private routerAddress: string;
  private quoterAddress: string;
  private defaultFee: number;
  private logger = getLogger();

  constructor(
    network: string,
    provider: ethers.Provider,
    signer: ethers.Wallet,
    routerAddress?: string,
    quoterAddress?: string,
    defaultFee: number = 3000,
  ) {
    this.network = network;
    this.provider = provider;
    this.signer = signer;
    this.name = 'uniswap_v3';
    this.defaultFee = defaultFee;

    this.routerAddress = routerAddress || DEX_ROUTERS[network]?.uniswap_v3 || '';
    this.quoterAddress = quoterAddress || DEX_ROUTERS[network]?.uniswap_v3_quoter || '';

    if (!this.routerAddress) {
      throw new Error(`No V3 router address found for network ${network}`);
    }

    this.router = new ethers.Contract(this.routerAddress, UNISWAP_V3_ROUTER_ABI, this.signer);
    this.quoter = new ethers.Contract(this.quoterAddress, UNISWAP_V3_QUOTER_ABI, this.provider);

    this.logger.info(`UniswapV3 adapter initialized on ${network}, router: ${this.routerAddress}`);
  }

  async getPrice(tokenA: string, tokenB: string, decimalsA: number, decimalsB: number): Promise<number> {
    try {
      const amountIn = ethers.parseUnits('1', decimalsA);
      const amountOut = await this.quoter.quoteExactInputSingle(
        tokenA, tokenB, this.defaultFee, amountIn, 0
      );
      return parseFloat(ethers.formatUnits(amountOut, decimalsB));
    } catch (err) {
      this.logger.error(`V3 getPrice failed ${tokenA}/${tokenB}: ${err}`);
      throw err;
    }
  }

  async getQuote(
    tokenIn: string, tokenOut: string,
    amountIn: bigint,
    decimalsIn: number, decimalsOut: number,
  ): Promise<DexQuote> {
    try {
      const outputAmount = await this.quoter.quoteExactInputSingle(
        tokenIn, tokenOut, this.defaultFee, amountIn, 0
      ) as bigint;

      const inFloat = parseFloat(ethers.formatUnits(amountIn, decimalsIn));
      const outFloat = parseFloat(ethers.formatUnits(outputAmount, decimalsOut));
      const price = outFloat / inFloat;

      // Estimate price impact
      let priceImpact = 0;
      const smallAmount = amountIn / 100n;
      if (smallAmount > 0n) {
        try {
          const smallOut = await this.quoter.quoteExactInputSingle(
            tokenIn, tokenOut, this.defaultFee, smallAmount, 0
          ) as bigint;
          const refOut = parseFloat(ethers.formatUnits(smallOut, decimalsOut));
          const refIn = parseFloat(ethers.formatUnits(smallAmount, decimalsIn));
          const refPrice = refOut / refIn;
          priceImpact = Math.abs(1 - price / refPrice) * 100;
        } catch { /* ignore */ }
      }

      const feePercent = this.defaultFee / 10000; // 3000 -> 0.3%

      return {
        inputAmount: amountIn,
        outputAmount,
        price,
        priceImpact,
        path: [tokenIn, tokenOut],
        fee: feePercent,
      };
    } catch (err) {
      this.logger.error(`V3 quote failed: ${err}`);
      throw err;
    }
  }

  async swap(
    tokenIn: string, tokenOut: string,
    amountIn: bigint,
    minAmountOut: bigint,
    deadline?: number,
  ): Promise<ethers.TransactionResponse> {
    const dl = deadline || Math.floor(Date.now() / 1000) + 300;

    await this.approve(tokenIn, amountIn);

    this.logger.info(`Executing V3 swap: ${amountIn.toString()} ${tokenIn} -> ${tokenOut}, fee: ${this.defaultFee}`);

    try {
      const params = {
        tokenIn,
        tokenOut,
        fee: this.defaultFee,
        recipient: await this.signer.getAddress(),
        deadline: dl,
        amountIn,
        amountOutMinimum: minAmountOut,
        sqrtPriceLimitX96: 0,
      };

      const tx = await this.router.exactInputSingle(params);
      this.logger.info(`V3 Swap TX submitted: ${tx.hash}`);
      return tx;
    } catch (err) {
      this.logger.error(`V3 Swap failed: ${err}`);
      throw err;
    }
  }

  async approve(token: string, amount: bigint): Promise<ethers.TransactionResponse | null> {
    const current = await this.allowance(token);
    if (current >= amount) return null;

    const tokenContract = new ethers.Contract(token, ERC20_ABI, this.signer);
    this.logger.info(`Approving ${token} for V3 router`);
    const tx = await tokenContract.approve(this.routerAddress, ethers.MaxUint256);
    await tx.wait();
    this.logger.info(`V3 approval confirmed: ${tx.hash}`);
    return tx;
  }

  async allowance(token: string): Promise<bigint> {
    const tokenContract = new ethers.Contract(token, ERC20_ABI, this.provider);
    const wallet = await this.signer.getAddress();
    return tokenContract.allowance(wallet, this.routerAddress);
  }

  /**
   * 获取V3池子当前Tick和价格
   */
  async getPoolInfo(poolAddress: string): Promise<{
    sqrtPriceX96: bigint;
    tick: number;
    liquidity: bigint;
  }> {
    const pool = new ethers.Contract(poolAddress, UNISWAP_V3_POOL_ABI, this.provider);
    const [sqrtPriceX96, tick] = await pool.slot0();
    const liquidity = await pool.liquidity();
    return { sqrtPriceX96, tick, liquidity };
  }

  /**
   * 将 sqrtPriceX96 转换为实际价格
   */
  sqrtPriceX96ToPrice(sqrtPriceX96: bigint, decimalsA: number, decimalsB: number): number {
    const price = Number(sqrtPriceX96) / (2 ** 96);
    const priceSquared = price * price;
    return priceSquared * (10 ** (decimalsA - decimalsB));
  }

  setFee(fee: number): void {
    this.defaultFee = fee;
  }
}
