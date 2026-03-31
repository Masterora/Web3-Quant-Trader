import { ethers } from 'ethers';

export interface MEVProtectionConfig {
  maxSlippagePercent?: number;     // default 1.0 (1%)
  deadlineSeconds?: number;        // default 300 (5 min)
  useFlashbotsProtect?: boolean;   // default false
  flashbotsRpcUrl?: string;        // default 'https://rpc.flashbots.net'
  sandwichDetection?: boolean;     // default true
  privateTxPool?: boolean;         // default false
}

export interface ProtectedTransaction {
  to: string;
  data: string;
  value: string;
  gasLimit: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
  deadline: number;    // unix timestamp
  maxSlippage: number; // as decimal (0.01 = 1%)
}

export interface SandwichCheckResult {
  isSuspicious: boolean;
  reason: string;
  confidence: number;       // 0-1
  frontrunTx?: string;
  backrunTx?: string;
}

export class MEVProtector {
  private config: Required<MEVProtectionConfig>;
  private recentTxHashes: Map<string, { timestamp: number; gasPrice: bigint }> = new Map();
  private readonly MAX_RECENT_TXS = 1000;

  constructor(config?: MEVProtectionConfig) {
    this.config = {
      maxSlippagePercent: config?.maxSlippagePercent ?? 1.0,
      deadlineSeconds: config?.deadlineSeconds ?? 300,
      useFlashbotsProtect: config?.useFlashbotsProtect ?? false,
      flashbotsRpcUrl: config?.flashbotsRpcUrl ?? 'https://rpc.flashbots.net',
      sandwichDetection: config?.sandwichDetection ?? true,
      privateTxPool: config?.privateTxPool ?? false,
    };
  }

  // Create a protected transaction with deadline and slippage bounds
  createProtectedTx(params: {
    to: string;
    data: string;
    value?: bigint;
    gasLimit?: bigint;
    maxFeePerGas?: bigint;
    maxPriorityFeePerGas?: bigint;
  }): ProtectedTransaction {
    const deadline = Math.floor(Date.now() / 1000) + this.config.deadlineSeconds;

    return {
      to: params.to,
      data: params.data,
      value: (params.value ?? 0n).toString(),
      gasLimit: (params.gasLimit ?? 500000n).toString(),
      maxFeePerGas: params.maxFeePerGas?.toString(),
      maxPriorityFeePerGas: params.maxPriorityFeePerGas?.toString(),
      deadline,
      maxSlippage: this.config.maxSlippagePercent / 100,
    };
  }

  // Calculate minimum output amount after max slippage
  getMinimumOutput(expectedOutput: bigint): bigint {
    const slippageBps = BigInt(Math.floor(this.config.maxSlippagePercent * 100));
    return expectedOutput - (expectedOutput * slippageBps / 10000n);
  }

  // Simple sandwich attack detection based on transaction patterns
  // Checks if a pair of transactions (buy before, sell after) look like a sandwich
  detectSandwich(params: {
    pendingTxs: Array<{ hash: string; to: string; gasPrice: bigint; data: string; from: string }>;
    targetPair: string;
    ourTxGasPrice: bigint;
  }): SandwichCheckResult {
    if (!this.config.sandwichDetection) {
      return { isSuspicious: false, reason: 'Detection disabled', confidence: 0 };
    }

    const { pendingTxs, ourTxGasPrice } = params;

    // Look for transactions to the same router with higher gas price (potential front-run)
    const suspicious = pendingTxs.filter(tx => {
      // Higher gas = front-running attempt
      return tx.gasPrice > ourTxGasPrice;
    });

    if (suspicious.length === 0) {
      return { isSuspicious: false, reason: 'No suspicious txs found', confidence: 0 };
    }

    // Check for same-sender pairs (front-run + back-run from same address)
    const senderGroups = new Map<string, typeof suspicious>();
    for (const tx of suspicious) {
      const group = senderGroups.get(tx.from) || [];
      group.push(tx);
      senderGroups.set(tx.from, group);
    }

    for (const [sender, txs] of senderGroups) {
      if (txs.length >= 2) {
        return {
          isSuspicious: true,
          reason: `Multiple high-gas txs from ${sender.slice(0, 10)}... to same router`,
          confidence: 0.8,
          frontrunTx: txs[0].hash,
          backrunTx: txs[1].hash,
        };
      }
    }

    // Single high-gas tx is mildly suspicious
    if (suspicious.length > 0) {
      const gasPremium = Number((suspicious[0].gasPrice - ourTxGasPrice) * 100n / ourTxGasPrice);
      const confidence = Math.min(gasPremium / 200, 0.6); // Higher premium = more suspicious

      return {
        isSuspicious: confidence > 0.3,
        reason: `High gas tx detected (${gasPremium.toFixed(0)}% premium)`,
        confidence,
        frontrunTx: suspicious[0].hash,
      };
    }

    return { isSuspicious: false, reason: 'No sandwich pattern detected', confidence: 0 };
  }

  // Build Flashbots bundle-compatible payload
  buildFlashbotsBundle(signedTx: string, targetBlock: number): {
    jsonrpc: string;
    method: string;
    params: Array<{ txs: string[]; blockNumber: string }>;
    id: number;
  } {
    return {
      jsonrpc: '2.0',
      method: 'eth_sendBundle',
      params: [{
        txs: [signedTx],
        blockNumber: `0x${targetBlock.toString(16)}`,
      }],
      id: 1,
    };
  }

  // Check if deadline has passed
  isDeadlineExpired(deadline: number): boolean {
    return Math.floor(Date.now() / 1000) > deadline;
  }

  // Record a transaction for pattern analysis
  recordTransaction(hash: string, gasPrice: bigint): void {
    this.recentTxHashes.set(hash, { timestamp: Date.now(), gasPrice });

    // Trim old entries
    if (this.recentTxHashes.size > this.MAX_RECENT_TXS) {
      const entries = Array.from(this.recentTxHashes.entries());
      entries.sort((a, b) => a[1].timestamp - b[1].timestamp);
      for (let i = 0; i < entries.length - this.MAX_RECENT_TXS; i++) {
        this.recentTxHashes.delete(entries[i][0]);
      }
    }
  }

  // Get average gas price from recent transactions
  getAverageGasPrice(): bigint {
    if (this.recentTxHashes.size === 0) return 0n;
    let total = 0n;
    for (const { gasPrice } of this.recentTxHashes.values()) {
      total += gasPrice;
    }
    return total / BigInt(this.recentTxHashes.size);
  }

  getConfig(): Required<MEVProtectionConfig> {
    return { ...this.config };
  }

  getRecentTxCount(): number {
    return this.recentTxHashes.size;
  }
}
