import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  MEVProtector,
  MEVProtectionConfig,
  ProtectedTransaction,
  SandwichCheckResult,
} from '../dex/mev-protection';

describe('MEVProtector', () => {
  let protector: MEVProtector;

  beforeEach(() => {
    protector = new MEVProtector();
  });

  // ===================== constructor / getConfig =====================

  describe('getConfig', () => {
    it('should return full config with defaults when no config provided', () => {
      const config = protector.getConfig();
      expect(config.maxSlippagePercent).toBe(1.0);
      expect(config.deadlineSeconds).toBe(300);
      expect(config.useFlashbotsProtect).toBe(false);
      expect(config.flashbotsRpcUrl).toBe('https://rpc.flashbots.net');
      expect(config.sandwichDetection).toBe(true);
      expect(config.privateTxPool).toBe(false);
    });

    it('should merge partial config with defaults', () => {
      const custom = new MEVProtector({ maxSlippagePercent: 2.5, deadlineSeconds: 60 });
      const config = custom.getConfig();
      expect(config.maxSlippagePercent).toBe(2.5);
      expect(config.deadlineSeconds).toBe(60);
      expect(config.useFlashbotsProtect).toBe(false); // default preserved
      expect(config.sandwichDetection).toBe(true);     // default preserved
    });

    it('should return a copy, not a reference', () => {
      const config1 = protector.getConfig();
      const config2 = protector.getConfig();
      expect(config1).toEqual(config2);
      expect(config1).not.toBe(config2);
    });
  });

  // ===================== createProtectedTx =====================

  describe('createProtectedTx', () => {
    it('should set correct deadline based on config', () => {
      const now = Math.floor(Date.now() / 1000);
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
      });
      // deadline should be approximately now + 300 (default)
      expect(tx.deadline).toBeGreaterThanOrEqual(now + 299);
      expect(tx.deadline).toBeLessThanOrEqual(now + 301);
    });

    it('should set correct maxSlippage from config (1% = 0.01)', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
      });
      expect(tx.maxSlippage).toBe(0.01);
    });

    it('should use custom slippage percent', () => {
      const custom = new MEVProtector({ maxSlippagePercent: 2.5 });
      const tx = custom.createProtectedTx({ to: '0xRouter', data: '0x' });
      expect(tx.maxSlippage).toBe(0.025);
    });

    it('should default value to "0" when not provided', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
      });
      expect(tx.value).toBe('0');
    });

    it('should use provided value as string', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
        value: 1000000000000000000n, // 1 ETH
      });
      expect(tx.value).toBe('1000000000000000000');
    });

    it('should default gasLimit to 500000 when not provided', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
      });
      expect(tx.gasLimit).toBe('500000');
    });

    it('should use provided gasLimit', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
        gasLimit: 300000n,
      });
      expect(tx.gasLimit).toBe('300000');
    });

    it('should pass through maxFeePerGas and maxPriorityFeePerGas', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
        maxFeePerGas: 30000000000n,
        maxPriorityFeePerGas: 2000000000n,
      });
      expect(tx.maxFeePerGas).toBe('30000000000');
      expect(tx.maxPriorityFeePerGas).toBe('2000000000');
    });

    it('should leave maxFeePerGas/maxPriorityFeePerGas undefined when not provided', () => {
      const tx = protector.createProtectedTx({
        to: '0xRouter',
        data: '0xSwapData',
      });
      expect(tx.maxFeePerGas).toBeUndefined();
      expect(tx.maxPriorityFeePerGas).toBeUndefined();
    });

    it('should respect custom deadline seconds', () => {
      const custom = new MEVProtector({ deadlineSeconds: 60 });
      const now = Math.floor(Date.now() / 1000);
      const tx = custom.createProtectedTx({ to: '0x1', data: '0x' });
      expect(tx.deadline).toBeGreaterThanOrEqual(now + 59);
      expect(tx.deadline).toBeLessThanOrEqual(now + 61);
    });
  });

  // ===================== getMinimumOutput =====================

  describe('getMinimumOutput', () => {
    it('should calculate correctly for 1% slippage (default)', () => {
      // 1% slippage = 100 bps; 10000 - (10000 * 100 / 10000) = 10000 - 100 = 9900
      const result = protector.getMinimumOutput(10000n);
      expect(result).toBe(9900n);
    });

    it('should return same output for 0% slippage', () => {
      const zeroSlippage = new MEVProtector({ maxSlippagePercent: 0 });
      const result = zeroSlippage.getMinimumOutput(10000n);
      expect(result).toBe(10000n);
    });

    it('should handle 0 input', () => {
      const result = protector.getMinimumOutput(0n);
      expect(result).toBe(0n);
    });

    it('should calculate correctly for 0.5% slippage', () => {
      const half = new MEVProtector({ maxSlippagePercent: 0.5 });
      // 0.5% = 50 bps; 10000 - (10000 * 50 / 10000) = 10000 - 50 = 9950
      const result = half.getMinimumOutput(10000n);
      expect(result).toBe(9950n);
    });

    it('should calculate correctly for large amounts', () => {
      const result = protector.getMinimumOutput(1000000000000000000n); // 1e18
      // 1% of 1e18 = 1e16
      expect(result).toBe(990000000000000000n);
    });

    it('should calculate correctly for 3% slippage', () => {
      const high = new MEVProtector({ maxSlippagePercent: 3.0 });
      // 3% = 300 bps; 10000 - (10000 * 300 / 10000) = 10000 - 300 = 9700
      const result = high.getMinimumOutput(10000n);
      expect(result).toBe(9700n);
    });
  });

  // ===================== detectSandwich =====================

  describe('detectSandwich', () => {
    it('should return not suspicious when detection is disabled', () => {
      const noDetect = new MEVProtector({ sandwichDetection: false });
      const result = noDetect.detectSandwich({
        pendingTxs: [
          { hash: '0xabc', to: '0xRouter', gasPrice: 100n, data: '0x', from: '0xAttacker' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 50n,
      });
      expect(result.isSuspicious).toBe(false);
      expect(result.reason).toBe('Detection disabled');
      expect(result.confidence).toBe(0);
    });

    it('should detect multi-tx from same sender as high-confidence sandwich', () => {
      const result = protector.detectSandwich({
        pendingTxs: [
          { hash: '0xfront', to: '0xRouter', gasPrice: 200n, data: '0x', from: '0xAttacker123456' },
          { hash: '0xback', to: '0xRouter', gasPrice: 150n, data: '0x', from: '0xAttacker123456' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });
      expect(result.isSuspicious).toBe(true);
      expect(result.confidence).toBe(0.8);
      expect(result.frontrunTx).toBe('0xfront');
      expect(result.backrunTx).toBe('0xback');
      expect(result.reason).toContain('Multiple high-gas txs');
    });

    it('should detect single high-gas tx as mildly suspicious', () => {
      // gas premium = (200 - 100) * 100 / 100 = 100%
      // confidence = min(100/200, 0.6) = min(0.5, 0.6) = 0.5
      const result = protector.detectSandwich({
        pendingTxs: [
          { hash: '0xsingle', to: '0xRouter', gasPrice: 200n, data: '0x', from: '0xSomeone' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });
      expect(result.isSuspicious).toBe(true); // 0.5 > 0.3
      expect(result.confidence).toBe(0.5);
      expect(result.frontrunTx).toBe('0xsingle');
      expect(result.backrunTx).toBeUndefined();
    });

    it('should return clean when no suspicious txs found', () => {
      const result = protector.detectSandwich({
        pendingTxs: [
          { hash: '0xnormal', to: '0xRouter', gasPrice: 50n, data: '0x', from: '0xNormal' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });
      expect(result.isSuspicious).toBe(false);
      expect(result.reason).toBe('No suspicious txs found');
      expect(result.confidence).toBe(0);
    });

    it('should return clean when pendingTxs is empty', () => {
      const result = protector.detectSandwich({
        pendingTxs: [],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });
      expect(result.isSuspicious).toBe(false);
      expect(result.confidence).toBe(0);
    });

    it('should scale confidence with gas premium', () => {
      // Low premium: (110 - 100) * 100 / 100 = 10%
      // confidence = min(10/200, 0.6) = 0.05
      const lowPremium = protector.detectSandwich({
        pendingTxs: [
          { hash: '0xlow', to: '0xRouter', gasPrice: 110n, data: '0x', from: '0xSender' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });

      // High premium: (400 - 100) * 100 / 100 = 300%
      // confidence = min(300/200, 0.6) = min(1.5, 0.6) = 0.6
      const highPremium = protector.detectSandwich({
        pendingTxs: [
          { hash: '0xhigh', to: '0xRouter', gasPrice: 400n, data: '0x', from: '0xSender' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });

      expect(highPremium.confidence).toBeGreaterThan(lowPremium.confidence);
      expect(highPremium.confidence).toBe(0.6); // capped
      expect(lowPremium.confidence).toBe(0.05);
    });

    it('should not mark as suspicious when gas premium is very low', () => {
      // premium = (105-100)*100/100 = 5%, confidence = 5/200 = 0.025 < 0.3
      const result = protector.detectSandwich({
        pendingTxs: [
          { hash: '0xlow', to: '0xRouter', gasPrice: 105n, data: '0x', from: '0xSender' },
        ],
        targetPair: 'WETH/USDC',
        ourTxGasPrice: 100n,
      });
      expect(result.isSuspicious).toBe(false);
      expect(result.confidence).toBeLessThan(0.3);
    });
  });

  // ===================== buildFlashbotsBundle =====================

  describe('buildFlashbotsBundle', () => {
    it('should produce correct JSON-RPC format', () => {
      const bundle = protector.buildFlashbotsBundle('0xSignedTxData', 18000000);
      expect(bundle.jsonrpc).toBe('2.0');
      expect(bundle.method).toBe('eth_sendBundle');
      expect(bundle.id).toBe(1);
      expect(bundle.params).toHaveLength(1);
      expect(bundle.params[0].txs).toEqual(['0xSignedTxData']);
    });

    it('should encode block number as hex string', () => {
      const bundle = protector.buildFlashbotsBundle('0xSignedTx', 18000000);
      expect(bundle.params[0].blockNumber).toBe('0x' + (18000000).toString(16));
      expect(bundle.params[0].blockNumber).toBe('0x112a880');
    });

    it('should encode small block numbers correctly', () => {
      const bundle = protector.buildFlashbotsBundle('0xTx', 255);
      expect(bundle.params[0].blockNumber).toBe('0xff');
    });

    it('should encode block 0 correctly', () => {
      const bundle = protector.buildFlashbotsBundle('0xTx', 0);
      expect(bundle.params[0].blockNumber).toBe('0x0');
    });
  });

  // ===================== isDeadlineExpired =====================

  describe('isDeadlineExpired', () => {
    it('should return false when deadline is in the future', () => {
      const futureDeadline = Math.floor(Date.now() / 1000) + 600;
      expect(protector.isDeadlineExpired(futureDeadline)).toBe(false);
    });

    it('should return true when deadline is in the past', () => {
      const pastDeadline = Math.floor(Date.now() / 1000) - 10;
      expect(protector.isDeadlineExpired(pastDeadline)).toBe(true);
    });

    it('should return false when deadline is exactly now (not expired yet)', () => {
      // The check is strictly >, so exact match is not expired
      const now = Math.floor(Date.now() / 1000);
      expect(protector.isDeadlineExpired(now)).toBe(false);
    });
  });

  // ===================== recordTransaction / getRecentTxCount =====================

  describe('recordTransaction', () => {
    it('should store a transaction and increment count', () => {
      expect(protector.getRecentTxCount()).toBe(0);
      protector.recordTransaction('0xhash1', 100n);
      expect(protector.getRecentTxCount()).toBe(1);
      protector.recordTransaction('0xhash2', 200n);
      expect(protector.getRecentTxCount()).toBe(2);
    });

    it('should overwrite duplicate hash', () => {
      protector.recordTransaction('0xhash1', 100n);
      protector.recordTransaction('0xhash1', 200n);
      expect(protector.getRecentTxCount()).toBe(1);
    });

    it('should trim old entries when exceeding MAX_RECENT_TXS', () => {
      // MAX_RECENT_TXS is 1000; add 1002 entries to trigger trimming
      for (let i = 0; i < 1002; i++) {
        protector.recordTransaction(`0xhash${i}`, BigInt(i));
      }
      expect(protector.getRecentTxCount()).toBeLessThanOrEqual(1000);
    });
  });

  // ===================== getAverageGasPrice =====================

  describe('getAverageGasPrice', () => {
    it('should return 0n when no transactions recorded', () => {
      expect(protector.getAverageGasPrice()).toBe(0n);
    });

    it('should calculate correct average', () => {
      protector.recordTransaction('0xhash1', 100n);
      protector.recordTransaction('0xhash2', 200n);
      protector.recordTransaction('0xhash3', 300n);
      // (100 + 200 + 300) / 3 = 200
      expect(protector.getAverageGasPrice()).toBe(200n);
    });

    it('should handle single transaction', () => {
      protector.recordTransaction('0xonly', 42n);
      expect(protector.getAverageGasPrice()).toBe(42n);
    });

    it('should handle bigint integer division (truncation)', () => {
      protector.recordTransaction('0xa', 10n);
      protector.recordTransaction('0xb', 11n);
      // (10 + 11) / 2 = 10 (bigint truncation)
      expect(protector.getAverageGasPrice()).toBe(10n);
    });
  });
});
