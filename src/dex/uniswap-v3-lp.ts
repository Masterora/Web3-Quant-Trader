export interface LPPositionInfo {
  tokenId: number;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  tokensOwed0: bigint;
  tokensOwed1: bigint;
  feeGrowth0: bigint;
  feeGrowth1: bigint;
}

export class UniswapV3LPManager {
  private positionManagerAddress: string;

  constructor(positionManagerAddress?: string) {
    // Uniswap V3 NonfungiblePositionManager on Ethereum mainnet
    this.positionManagerAddress =
      positionManagerAddress ?? '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
  }

  /**
   * Convert price to Uniswap V3 tick.
   * tick = floor(log(price) / log(1.0001)), then rounded to nearest tickSpacing.
   */
  priceToTick(price: number, tickSpacing: number = 60): number {
    const rawTick = Math.floor(Math.log(price) / Math.log(1.0001));
    return Math.round(rawTick / tickSpacing) * tickSpacing;
  }

  /**
   * Convert tick to price.
   * price = 1.0001 ^ tick
   */
  tickToPrice(tick: number): number {
    return Math.pow(1.0001, tick);
  }

  /**
   * Encode mint (add liquidity) parameters.
   * Returns the target address and hex-encoded data.
   */
  encodeMintParams(params: {
    token0: string;
    token1: string;
    fee: number;
    tickLower: number;
    tickUpper: number;
    amount0Desired: string;
    amount1Desired: string;
    amount0Min: string;
    amount1Min: string;
    recipient: string;
    deadline: number;
  }): { to: string; data: string } {
    const payload = {
      method: 'mint',
      params: {
        token0: params.token0,
        token1: params.token1,
        fee: params.fee,
        tickLower: params.tickLower,
        tickUpper: params.tickUpper,
        amount0Desired: params.amount0Desired,
        amount1Desired: params.amount1Desired,
        amount0Min: params.amount0Min,
        amount1Min: params.amount1Min,
        recipient: params.recipient,
        deadline: params.deadline,
      },
    };
    const data = Buffer.from(JSON.stringify(payload)).toString('hex');
    return {
      to: this.positionManagerAddress,
      data: `0x${data}`,
    };
  }

  /**
   * Encode collect fees parameters.
   */
  encodeCollectParams(params: {
    tokenId: number;
    recipient: string;
  }): { to: string; data: string } {
    const payload = {
      method: 'collect',
      params: {
        tokenId: params.tokenId,
        recipient: params.recipient,
        amount0Max: '340282366920938463463374607431768211455', // uint128 max
        amount1Max: '340282366920938463463374607431768211455',
      },
    };
    const data = Buffer.from(JSON.stringify(payload)).toString('hex');
    return {
      to: this.positionManagerAddress,
      data: `0x${data}`,
    };
  }

  /**
   * Encode remove liquidity (decreaseLiquidity) parameters.
   */
  encodeRemoveLiquidityParams(params: {
    tokenId: number;
    liquidity: string;
    amount0Min: string;
    amount1Min: string;
    deadline: number;
  }): { to: string; data: string } {
    const payload = {
      method: 'decreaseLiquidity',
      params: {
        tokenId: params.tokenId,
        liquidity: params.liquidity,
        amount0Min: params.amount0Min,
        amount1Min: params.amount1Min,
        deadline: params.deadline,
      },
    };
    const data = Buffer.from(JSON.stringify(payload)).toString('hex');
    return {
      to: this.positionManagerAddress,
      data: `0x${data}`,
    };
  }

  /**
   * Get the position manager contract address.
   */
  getPositionManagerAddress(): string {
    return this.positionManagerAddress;
  }

  /**
   * Calculate optimal tick range from price range, aligned to tick spacing.
   */
  calculateTickRange(
    lowerPrice: number,
    upperPrice: number,
    tickSpacing: number = 60,
  ): { tickLower: number; tickUpper: number } {
    const tickLower = this.priceToTick(lowerPrice, tickSpacing);
    const tickUpper = this.priceToTick(upperPrice, tickSpacing);
    return { tickLower, tickUpper };
  }
}
