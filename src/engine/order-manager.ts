import { ethers } from 'ethers';
import crypto from 'crypto';
import { getLogger } from '../utils/logger';
import { getConfig } from '../config';
import { OrderRequest, Trade, Position } from '../utils/types';
import { PriceFeed } from '../dex/price-feed';
import { RiskManager } from './risk-manager';
import { insertTrade, updateTradeStatus, upsertPosition, closePosition, getPositionByPair } from '../data/database';

/**
 * 订单管理器 - 负责订单创建、执行、状态追踪
 */
export class OrderManager {
  private priceFeed: PriceFeed;
  private riskManager: RiskManager;
  private logger = getLogger();

  constructor(priceFeed: PriceFeed, riskManager: RiskManager) {
    this.priceFeed = priceFeed;
    this.riskManager = riskManager;
  }

  /**
   * 执行买入订单
   */
  async executeBuy(request: OrderRequest): Promise<Trade | null> {
    const tradeId = this.generateTradeId();
    const config = getConfig();

    this.logger.info(`[ORDER] Executing BUY: ${request.pair}, amount: ${request.amount}, strategy: ${request.strategy}`);

    const trade: Trade = {
      id: tradeId,
      pair: request.pair,
      network: request.network,
      side: 'BUY',
      price: request.signal.price,
      amount: request.amount,
      valueUSD: request.amount * request.signal.price,
      fee: 0,
      feeToken: '',
      txHash: '',
      strategy: request.strategy,
      signal: request.signal,
      timestamp: Date.now(),
      status: 'pending',
    };

    insertTrade(trade);

    if (config.mode === 'live') {
      return this.executeLiveTrade(trade, request);
    } else {
      return this.executePaperTrade(trade, request);
    }
  }

  /**
   * 执行卖出订单
   */
  async executeSell(request: OrderRequest): Promise<Trade | null> {
    const tradeId = this.generateTradeId();
    const config = getConfig();

    this.logger.info(`[ORDER] Executing SELL: ${request.pair}, amount: ${request.amount}, strategy: ${request.strategy}`);

    const trade: Trade = {
      id: tradeId,
      pair: request.pair,
      network: request.network,
      side: 'SELL',
      price: request.signal.price,
      amount: request.amount,
      valueUSD: request.amount * request.signal.price,
      fee: 0,
      feeToken: '',
      txHash: '',
      strategy: request.strategy,
      signal: request.signal,
      timestamp: Date.now(),
      status: 'pending',
    };

    insertTrade(trade);

    if (config.mode === 'live') {
      return this.executeLiveTrade(trade, request);
    } else {
      return this.executePaperTrade(trade, request);
    }
  }

  /**
   * 实盘交易执行
   */
  private async executeLiveTrade(trade: Trade, request: OrderRequest): Promise<Trade | null> {
    const adapter = this.priceFeed.getAdapter(request.pair);
    if (!adapter) {
      this.logger.error(`No DEX adapter for ${request.pair}`);
      updateTradeStatus(trade.id, 'failed');
      return null;
    }

    try {
      const pairConfig = getConfig().tradingPairs.find(p => p.name === request.pair);
      if (!pairConfig) {
        throw new Error(`Pair config not found: ${request.pair}`);
      }

      const [tokenIn, tokenOut] = trade.side === 'BUY'
        ? [pairConfig.tokenB, pairConfig.tokenA]
        : [pairConfig.tokenA, pairConfig.tokenB];

      const [decimalsIn, decimalsOut] = trade.side === 'BUY'
        ? [pairConfig.decimalsB, pairConfig.decimalsA]
        : [pairConfig.decimalsA, pairConfig.decimalsB];

      // 计算输入量
      const amountIn = trade.side === 'BUY'
        ? ethers.parseUnits((trade.amount * trade.price).toFixed(decimalsIn), decimalsIn)
        : ethers.parseUnits(trade.amount.toFixed(decimalsIn), decimalsIn);

      // 获取报价
      const quote = await adapter.getQuote(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut);

      // 检查滑点
      if (quote.priceImpact > request.maxSlippage) {
        this.logger.warn(`Slippage too high for ${request.pair}: ${quote.priceImpact.toFixed(2)}% > ${request.maxSlippage}%`);
        updateTradeStatus(trade.id, 'failed');
        return null;
      }

      // 计算最小输出量（考虑滑点容忍度）
      const slippageFactor = BigInt(Math.floor((1 - request.maxSlippage / 100) * 10000));
      const minAmountOut = (quote.outputAmount * slippageFactor) / 10000n;

      // 执行交换
      const tx = await adapter.swap(tokenIn, tokenOut, amountIn, minAmountOut);

      trade.txHash = tx.hash;
      trade.status = 'pending';
      updateTradeStatus(trade.id, 'pending', tx.hash);

      this.logger.info(`TX submitted: ${tx.hash}`);

      // 等待确认
      const receipt = await tx.wait();
      if (receipt && receipt.status === 1) {
        trade.status = 'confirmed';
        trade.gasUsed = Number(receipt.gasUsed);
        trade.gasPrice = receipt.gasPrice ? Number(ethers.formatUnits(receipt.gasPrice, 'gwei')) : undefined;
        updateTradeStatus(trade.id, 'confirmed');

        this.logger.info(`Trade confirmed: ${trade.id} (TX: ${tx.hash})`);

        // 更新持仓
        this.updatePosition(trade);
        this.riskManager.recordTrade(trade.pair);

        return trade;
      } else {
        trade.status = 'failed';
        updateTradeStatus(trade.id, 'failed');
        this.logger.error(`Trade failed: ${trade.id} (TX: ${tx.hash})`);
        return null;
      }
    } catch (err) {
      this.logger.error(`Live trade execution failed: ${err}`);
      updateTradeStatus(trade.id, 'failed');
      return null;
    }
  }

  /**
   * 模拟交易执行
   */
  private async executePaperTrade(trade: Trade, request: OrderRequest): Promise<Trade | null> {
    // 模拟滑点和延迟
    const simulatedPrice = this.priceFeed.simulateSwapPrice(request.pair, trade.side, trade.amount);
    if (!simulatedPrice) {
      updateTradeStatus(trade.id, 'failed');
      return null;
    }

    trade.price = simulatedPrice;
    trade.valueUSD = trade.amount * simulatedPrice;
    trade.fee = trade.valueUSD * 0.003; // 模拟0.3%手续费
    trade.feeToken = 'USD';
    trade.txHash = `paper_${trade.id}`;
    trade.status = 'confirmed';
    trade.slippage = Math.abs(simulatedPrice - request.signal.price) / request.signal.price * 100;

    // 只更新最终状态，不重复 insert（初始 insert 已在 executeBuy/executeSell 中完成）
    insertTrade(trade); // INSERT OR REPLACE with final values

    this.logger.info(`[PAPER] ${trade.side} ${trade.amount.toFixed(6)} @ $${trade.price.toFixed(2)} = $${trade.valueUSD.toFixed(2)} (slippage: ${trade.slippage?.toFixed(3)}%)`);

    // 更新持仓
    this.updatePosition(trade);
    this.riskManager.recordTrade(trade.pair);

    return trade;
  }

  /**
   * 根据交易更新持仓
   */
  private updatePosition(trade: Trade): void {
    const existingPosition = getPositionByPair(trade.pair);

    if (trade.side === 'BUY') {
      if (existingPosition) {
        // 加仓: 计算平均成本
        const totalAmount = existingPosition.amount + trade.amount;
        const totalCost = existingPosition.entryPrice * existingPosition.amount + trade.price * trade.amount;
        const avgPrice = totalCost / totalAmount;

        const position: Position = {
          ...existingPosition,
          entryPrice: avgPrice,
          currentPrice: trade.price,
          amount: totalAmount,
          valueUSD: totalAmount * trade.price,
          unrealizedPnl: (trade.price - avgPrice) * totalAmount,
          unrealizedPnlPercent: ((trade.price - avgPrice) / avgPrice) * 100,
          highestPrice: Math.max(existingPosition.highestPrice, trade.price),
        };
        upsertPosition(position);
      } else {
        // 新开仓
        const stopLoss = this.riskManager.calculateStopLoss(trade.price, 'LONG');
        const takeProfit = this.riskManager.calculateTakeProfit(trade.price, 'LONG');

        const position: Position = {
          id: this.generateTradeId(),
          pair: trade.pair,
          network: trade.network,
          side: 'LONG',
          entryPrice: trade.price,
          currentPrice: trade.price,
          amount: trade.amount,
          valueUSD: trade.valueUSD,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          stopLoss,
          takeProfit,
          trailingStop: stopLoss,
          highestPrice: trade.price,
          openedAt: trade.timestamp,
          strategy: trade.strategy,
        };
        upsertPosition(position);
        this.logger.info(`New position opened: ${trade.pair} @ $${trade.price.toFixed(2)}, SL: $${stopLoss.toFixed(2)}, TP: $${takeProfit.toFixed(2)}`);
      }
    } else if (trade.side === 'SELL' && existingPosition) {
      if (trade.amount >= existingPosition.amount * 0.99) {
        // 全部平仓
        closePosition(existingPosition.id);
        this.logger.info(`Position closed: ${trade.pair}, PnL: $${((trade.price - existingPosition.entryPrice) * existingPosition.amount).toFixed(2)}`);
      } else {
        // 部分平仓
        const remainingAmount = existingPosition.amount - trade.amount;
        const position: Position = {
          ...existingPosition,
          currentPrice: trade.price,
          amount: remainingAmount,
          valueUSD: remainingAmount * trade.price,
          unrealizedPnl: (trade.price - existingPosition.entryPrice) * remainingAmount,
          unrealizedPnlPercent: ((trade.price - existingPosition.entryPrice) / existingPosition.entryPrice) * 100,
        };
        upsertPosition(position);
      }
    } else if (trade.side === 'SELL' && !existingPosition) {
      // Open SHORT position (CEX or margin-enabled exchanges)
      const stopLoss = this.riskManager.calculateStopLoss(trade.price, 'SHORT');
      const takeProfit = this.riskManager.calculateTakeProfit(trade.price, 'SHORT');

      const position: Position = {
        id: this.generateTradeId(),
        pair: trade.pair,
        network: trade.network,
        side: 'SHORT',
        entryPrice: trade.price,
        currentPrice: trade.price,
        amount: trade.amount,
        valueUSD: trade.valueUSD,
        unrealizedPnl: 0,
        unrealizedPnlPercent: 0,
        stopLoss,
        takeProfit,
        trailingStop: stopLoss,
        highestPrice: trade.price,
        openedAt: trade.timestamp,
        strategy: trade.strategy,
      };
      upsertPosition(position);
      this.logger.info(`Short position opened: ${trade.pair} @ $${trade.price.toFixed(2)}, SL: $${stopLoss.toFixed(2)}, TP: $${takeProfit.toFixed(2)}`);
    }
  }

  private generateTradeId(): string {
    return crypto.randomUUID();
  }
}
