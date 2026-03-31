export interface FlashLoanParams {
  loanToken: string;           // token address to borrow
  loanAmount: string;          // amount in wei
  swapSteps: SwapStep[];       // buy on cheap DEX, sell on expensive DEX
  expectedProfit: string;      // minimum profit in wei
}

export interface SwapStep {
  dex: string;                 // DEX name
  router: string;              // router address
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  minAmountOut: string;
}

export interface FlashLoanResult {
  success: boolean;
  txHash?: string;
  profit?: string;
  gasUsed?: string;
  error?: string;
}

// Aave V3 flash loan pool ABI (minimal)
export const AAVE_V3_POOL_ABI = [
  'function flashLoanSimple(address receiverAddress, address asset, uint256 amount, bytes calldata params, uint16 referralCode) external',
];

export class FlashLoanExecutor {
  private aavePoolAddress: string;

  constructor(aavePoolAddress?: string) {
    // Aave V3 on Ethereum mainnet
    this.aavePoolAddress = aavePoolAddress ?? '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
  }

  /** Encode flash loan parameters for Aave V3 */
  encodeFlashLoanParams(params: FlashLoanParams): {
    poolAddress: string;
    asset: string;
    amount: string;
    calldata: string;
  } {
    // Encode the swap steps as the callback params
    const encodedSteps = JSON.stringify(params.swapSteps);
    const calldata = Buffer.from(encodedSteps).toString('hex');

    return {
      poolAddress: this.aavePoolAddress,
      asset: params.loanToken,
      amount: params.loanAmount,
      calldata: `0x${calldata}`,
    };
  }

  /** Calculate flash loan fee (Aave V3: 0.05% for most assets) */
  calculateFee(amount: bigint, feePercent?: number): bigint {
    const fee = feePercent ?? 0.05;
    return (amount * BigInt(Math.floor(fee * 100))) / 10000n;
  }

  /** Calculate if arb is profitable after fees */
  isProfitable(params: {
    buyPrice: number;
    sellPrice: number;
    loanAmountUSD: number;
    flashLoanFeePercent?: number;
    gasCostUSD: number;
    tradingFeePercent?: number;   // DEX fee, default 0.3%
  }): {
    profitable: boolean;
    netProfitUSD: number;
    breakdown: {
      grossProfit: number;
      flashFee: number;
      tradingFees: number;
      gasCost: number;
    };
  } {
    const { buyPrice, sellPrice, loanAmountUSD, gasCostUSD } = params;
    const flashFeePercent = params.flashLoanFeePercent ?? 0.05;
    const tradingFeePercent = params.tradingFeePercent ?? 0.3;

    const quantity = loanAmountUSD / buyPrice;
    const grossProfit = quantity * (sellPrice - buyPrice);
    const flashFee = loanAmountUSD * flashFeePercent / 100;
    const tradingFees = loanAmountUSD * tradingFeePercent / 100 * 2; // buy + sell

    const netProfitUSD = grossProfit - flashFee - tradingFees - gasCostUSD;

    return {
      profitable: netProfitUSD > 0,
      netProfitUSD,
      breakdown: {
        grossProfit,
        flashFee,
        tradingFees,
        gasCost: gasCostUSD,
      },
    };
  }

  getPoolAddress(): string {
    return this.aavePoolAddress;
  }
}
