import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { DexQuote } from '../utils/types';
import {
  IDexAdapter,
  ERC20_ABI,
  UNISWAP_V2_ROUTER_ABI,
  UNISWAP_V2_PAIR_ABI,
  UNISWAP_V2_FACTORY_ABI,
  DEX_ROUTERS,
} from './dex-interface';

/**
 * Uniswap V2 / PancakeSwap / SushiSwap 适配器
 */
export class UniswapV2Adapter implements IDexAdapter {
  name: string;
  network: string;
  private provider: ethers.Provider;
  private signer: ethers.Wallet;
  private router: ethers.Contract;
  private routerAddress: string;
  private logger = getLogger();

  constructor(
    network: string,
    provider: ethers.Provider,
    signer: ethers.Wallet,
    routerAddress?: string,
    name?: string,
  ) {
    this.network = network;
    this.provider = provider;
    this.signer = signer;
    this.name = name || 'uniswap_v2';

    // Determine router address
    this.routerAddress = routerAddress
      || DEX_ROUTERS[network]?.uniswap_v2
      || DEX_ROUTERS[network]?.pancakeswap
      || '';

    if (!this.routerAddress) {
      throw new Error(`No V2 router address found for network ${network}`);
    }

    this.router = new ethers.Contract(this.routerAddress, UNISWAP_V2_ROUTER_ABI, this.signer);
    this.logger.info(`UniswapV2 adapter initialized: ${this.name} on ${network}, router: ${this.routerAddress}`);
  }

  async getPrice(tokenA: string, tokenB: string, decimalsA: number, decimalsB: number): Promise<number> {
    try {
      const amountIn = ethers.parseUnits('1', decimalsA);
      const amounts = await this.router.getAmountsOut(amountIn, [tokenA, tokenB]);
      const amountOut = amounts[1];
      return parseFloat(ethers.formatUnits(amountOut, decimalsB));
    } catch (err) {
      this.logger.error(`Failed to get price ${tokenA}/${tokenB}: ${err}`);
      throw err;
    }
  }

  async getQuote(
    tokenIn: string, tokenOut: string,
    amountIn: bigint,
    decimalsIn: number, decimalsOut: number,
  ): Promise<DexQuote> {
    try {
      const amounts = await this.router.getAmountsOut(amountIn, [tokenIn, tokenOut]);
      const outputAmount = amounts[1] as bigint;

      // Calculate price
      const inFloat = parseFloat(ethers.formatUnits(amountIn, decimalsIn));
      const outFloat = parseFloat(ethers.formatUnits(outputAmount, decimalsOut));
      const price = outFloat / inFloat;

      // Estimate price impact by comparing with a small amount
      const smallAmount = amountIn / 100n;
      let priceImpact = 0;
      if (smallAmount > 0n) {
        try {
          const smallAmounts = await this.router.getAmountsOut(smallAmount, [tokenIn, tokenOut]);
          const smallOut = parseFloat(ethers.formatUnits(smallAmounts[1], decimalsOut));
          const smallIn = parseFloat(ethers.formatUnits(smallAmount, decimalsIn));
          const referencePrice = smallOut / smallIn;
          priceImpact = Math.abs(1 - price / referencePrice) * 100;
        } catch {
          // ignore
        }
      }

      return {
        inputAmount: amountIn,
        outputAmount,
        price,
        priceImpact,
        path: [tokenIn, tokenOut],
        fee: 0.3, // 0.3% standard V2 fee
      };
    } catch (err) {
      this.logger.error(`Failed to get quote: ${err}`);
      throw err;
    }
  }

  async swap(
    tokenIn: string, tokenOut: string,
    amountIn: bigint,
    minAmountOut: bigint,
    deadline?: number,
  ): Promise<ethers.TransactionResponse> {
    const dl = deadline || Math.floor(Date.now() / 1000) + 300; // 5 minutes

    // Check if we need to approve first
    await this.approve(tokenIn, amountIn);

    this.logger.info(`Executing V2 swap: ${amountIn.toString()} ${tokenIn} -> ${tokenOut}`);

    try {
      const tx = await this.router.swapExactTokensForTokens(
        amountIn,
        minAmountOut,
        [tokenIn, tokenOut],
        await this.signer.getAddress(),
        dl,
      );

      this.logger.info(`Swap TX submitted: ${tx.hash}`);
      return tx;
    } catch (err) {
      this.logger.error(`Swap failed: ${err}`);
      throw err;
    }
  }

  async approve(token: string, amount: bigint): Promise<ethers.TransactionResponse | null> {
    const currentAllowance = await this.allowance(token);
    if (currentAllowance >= amount) {
      return null; // Already approved
    }

    const tokenContract = new ethers.Contract(token, ERC20_ABI, this.signer);
    const maxUint256 = ethers.MaxUint256;

    this.logger.info(`Approving ${token} for router ${this.routerAddress}`);
    const tx = await tokenContract.approve(this.routerAddress, maxUint256);
    await tx.wait();
    this.logger.info(`Approval confirmed: ${tx.hash}`);
    return tx;
  }

  async allowance(token: string): Promise<bigint> {
    const tokenContract = new ethers.Contract(token, ERC20_ABI, this.provider);
    const walletAddress = await this.signer.getAddress();
    return tokenContract.allowance(walletAddress, this.routerAddress);
  }

  /**
   * 获取交易对的池子储备量
   */
  async getReserves(tokenA: string, tokenB: string): Promise<{ reserveA: bigint; reserveB: bigint }> {
    const factoryAddress = await this.router.factory();
    const factory = new ethers.Contract(factoryAddress, UNISWAP_V2_FACTORY_ABI, this.provider);
    const pairAddress = await factory.getPair(tokenA, tokenB);

    if (pairAddress === ethers.ZeroAddress) {
      throw new Error(`No pair found for ${tokenA}/${tokenB}`);
    }

    const pair = new ethers.Contract(pairAddress, UNISWAP_V2_PAIR_ABI, this.provider);
    const [reserve0, reserve1] = await pair.getReserves();
    const token0 = await pair.token0();

    if (token0.toLowerCase() === tokenA.toLowerCase()) {
      return { reserveA: reserve0, reserveB: reserve1 };
    }
    return { reserveA: reserve1, reserveB: reserve0 };
  }
}
