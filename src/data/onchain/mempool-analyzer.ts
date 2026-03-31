/**
 * MempoolAnalyzer — classifies pending transactions from the mempool
 * by inspecting function selectors and emitting typed events.
 */
import { EventEmitter } from 'events';
import { MempoolTransaction } from './onchain-types';

interface ClassificationRule {
  selector: string;
  classification: 'swap' | 'liquidation' | 'transfer' | 'approval';
}

export class MempoolAnalyzer extends EventEmitter {
  private running = false;
  private transactions: MempoolTransaction[] = [];
  private maxBufferSize: number;
  private classificationRules: ClassificationRule[];

  constructor(config?: { maxBufferSize?: number }) {
    super();
    this.maxBufferSize = config?.maxBufferSize ?? 1000;

    // Define classification rules based on known function selectors
    this.classificationRules = [
      // DEX router swap selectors
      { selector: '0x38ed1739', classification: 'swap' },       // swapExactTokensForTokens
      { selector: '0x7ff36ab5', classification: 'swap' },       // swapExactETHForTokens
      { selector: '0x18cbafe5', classification: 'swap' },       // swapExactTokensForETH
      { selector: '0x5c11d795', classification: 'swap' },       // swapExactTokensForTokensSupportingFeeOnTransferTokens
      { selector: '0x8803dbee', classification: 'swap' },       // swapTokensForExactTokens
      // Liquidation selectors
      { selector: '0xe8eda9df', classification: 'liquidation' }, // Aave liquidationCall
      { selector: '0xabfcefbc', classification: 'liquidation' }, // Compound
      // ERC20 transfer
      { selector: '0xa9059cbb', classification: 'transfer' },   // transfer(address,uint256)
      // ERC20 approval
      { selector: '0x095ea7b3', classification: 'approval' },   // approve(address,uint256)
    ];
  }

  start(): void {
    this.running = true;
    this.emit('started');
    // In production, would connect to ETH pending transaction subscription
  }

  stop(): void {
    this.running = false;
    this.emit('stopped');
  }

  isRunning(): boolean {
    return this.running;
  }

  /**
   * Process a raw pending tx — classify it and store in buffer.
   */
  processTx(tx: {
    hash: string;
    from: string;
    to: string;
    value: string;
    data: string;
    gasPrice: number;
  }): MempoolTransaction {
    const classification = this.classifyTransaction(tx.data, tx.value);

    // Heuristic USD value estimation based on gas price for swap/liquidation
    let estimatedValueUSD: number | undefined;
    if (classification === 'swap' || classification === 'liquidation') {
      // Rough heuristic: higher gas = more valuable transaction
      // gasPrice in gwei * multiplier as a rough proxy
      estimatedValueUSD = (tx.gasPrice / 1e9) * 500;
    }

    const mempoolTx: MempoolTransaction = {
      hash: tx.hash,
      from: tx.from,
      to: tx.to,
      value: tx.value,
      data: tx.data,
      gasPrice: tx.gasPrice,
      timestamp: Date.now(),
      classification,
      estimatedValueUSD,
    };

    // Store in buffer, enforce maxBufferSize (evict oldest)
    this.transactions.push(mempoolTx);
    if (this.transactions.length > this.maxBufferSize) {
      this.transactions.splice(0, this.transactions.length - this.maxBufferSize);
    }

    // Emit events
    this.emit('transaction', mempoolTx);

    if (estimatedValueUSD !== undefined && estimatedValueUSD > 10000) {
      this.emit('whale_swap', mempoolTx);
    }

    if (classification === 'liquidation') {
      this.emit('liquidation', mempoolTx);
    }

    return mempoolTx;
  }

  /**
   * Classify a transaction based on its data field (function selector) and value.
   */
  classifyTransaction(
    data: string,
    value: string,
  ): 'swap' | 'liquidation' | 'transfer' | 'approval' | 'unknown' {
    if (data && data.length >= 10) {
      const selector = data.slice(0, 10).toLowerCase();
      for (const rule of this.classificationRules) {
        if (selector === rule.selector) {
          return rule.classification;
        }
      }
    }

    // ETH transfer: value > 0 with empty or short data
    const valueBig = parseFloat(value) || 0;
    if (valueBig > 0 && (!data || data === '0x' || data.length < 10)) {
      return 'transfer';
    }

    return 'unknown';
  }

  /**
   * Get recent transactions within a time window.
   */
  getRecentTransactions(windowMs: number = 60000): MempoolTransaction[] {
    const cutoff = Date.now() - windowMs;
    return this.transactions.filter((tx) => tx.timestamp >= cutoff);
  }

  /**
   * Get transactions filtered by classification type.
   */
  getTransactionsByType(type: string): MempoolTransaction[] {
    return this.transactions.filter((tx) => tx.classification === type);
  }

  /**
   * Aggregate stats from the current buffer.
   */
  getStats(): { total: number; byType: Record<string, number>; avgGasPrice: number } {
    const byType: Record<string, number> = {};
    let totalGas = 0;

    for (const tx of this.transactions) {
      byType[tx.classification] = (byType[tx.classification] || 0) + 1;
      totalGas += tx.gasPrice;
    }

    return {
      total: this.transactions.length,
      byType,
      avgGasPrice: this.transactions.length > 0 ? totalGas / this.transactions.length : 0,
    };
  }

  /**
   * Clear the transaction buffer.
   */
  clear(): void {
    this.transactions = [];
  }
}
