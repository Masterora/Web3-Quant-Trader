import { ethers } from 'ethers';
import crypto from 'crypto';
import { getLogger } from '../utils/logger';
import { getConfig } from '../config';
import { OrderRequest, Trade, Position } from '../utils/types';
import { PriceFeed } from '../dex/price-feed';
import { RiskManager } from './risk-manager';
import { insertTrade, updateTradeStatus, upsertPosition, closePosition, getPositionByPair } from '../data/database';
import { OrderStateMachine } from './order-state-machine';
import type { OrderStatus } from './order-state-machine';
import type { IUnifiedExchangeAdapter, ExchangeOrder, PlaceOrderRequest } from '../exchanges/interfaces';
import type { IDatabase } from '../data/db/interface';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';

/** Configuration for v3 order management capabilities. */
export interface OrderManagerV3Deps {
  adapter: IUnifiedExchangeAdapter;
  db: IDatabase;
  eventBus: EventBus;
}

/** Retry configuration defaults. */
const RETRY_BASE_DELAY_MS = 1000;
const RETRY_MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 5000;

/**
 * Order Manager — manages order creation, execution, state tracking.
 *
 * Backward-compatible: existing (priceFeed, riskManager) constructor still works.
 * When v3 deps are provided, enables state-machine-driven order lifecycle,
 * retry with exponential backoff, polling, and DB persistence.
 */
export class OrderManager {
  private priceFeed: PriceFeed;
  private riskManager: RiskManager;
  private logger = getLogger();

  // v3 components (optional for backward compatibility)
  private stateMachine: OrderStateMachine | null = null;
  private adapter: IUnifiedExchangeAdapter | null = null;
  private db: IDatabase | null = null;
  private eventBus: EventBus | null = null;
  private pollTimer: NodeJS.Timeout | null = null;

  constructor(priceFeed: PriceFeed, riskManager: RiskManager, v3Deps?: OrderManagerV3Deps) {
    this.priceFeed = priceFeed;
    this.riskManager = riskManager;

    if (v3Deps) {
      this.adapter = v3Deps.adapter;
      this.db = v3Deps.db;
      this.eventBus = v3Deps.eventBus;
      this.stateMachine = new OrderStateMachine(v3Deps.eventBus);
    }
  }

  // ---------------------------------------------------------------------------
  // v3: Unified order submission with state machine + retry
  // ---------------------------------------------------------------------------

  /**
   * Submit an order through the unified exchange adapter with state machine
   * tracking, DB persistence, and retry with exponential backoff.
   *
   * Requires v3 deps (adapter, db, eventBus) to be provided at construction.
   */
  async submitOrder(request: PlaceOrderRequest): Promise<ExchangeOrder> {
    if (!this.adapter || !this.db || !this.stateMachine) {
      throw new Error('OrderManager v3 deps (adapter, db, eventBus) are required for submitOrder');
    }

    const now = Date.now();
    const orderId = crypto.randomUUID();

    // Create local order record in PENDING state
    const localOrder: ExchangeOrder = {
      id: orderId,
      exchange: this.adapter.name,
      pair: request.pair,
      side: request.side,
      type: request.type,
      status: 'pending',
      price: request.price ?? 0,
      amount: request.amount,
      filledAmount: 0,
      filledPrice: 0,
      fee: 0,
      feeAsset: '',
      createdAt: now,
      updatedAt: now,
    };

    // Persist and emit CREATED event
    this.db.insertOrder(localOrder);
    this.eventBus!.emitSync(Events.ORDER_CREATED, {
      orderId,
      pair: request.pair,
      side: request.side,
      type: request.type,
      status: 'pending',
      price: request.price ?? 0,
      amount: request.amount,
      filledAmount: 0,
      timestamp: now,
    });

    // Attempt to place on exchange with exponential backoff retry
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < RETRY_MAX_ATTEMPTS; attempt++) {
      try {
        const exchangeOrder = await this.adapter.placeOrder(request);
        const targetStatus = exchangeOrder.status as OrderStatus;

        // Always transition through 'submitted' first — the FSM requires
        // pending -> submitted before reaching filled/partial/etc.
        // For MARKET orders the exchange may return 'filled' directly.
        this.stateMachine.transition(orderId, 'pending', 'submitted', exchangeOrder);

        let finalStatus: OrderStatus = 'submitted';

        // If the exchange already resolved to a further state (e.g., filled for
        // a MARKET order), apply the second transition.
        if (targetStatus !== 'submitted' && this.stateMachine.canTransition('submitted', targetStatus)) {
          this.stateMachine.transition(orderId, 'submitted', targetStatus, exchangeOrder);
          finalStatus = targetStatus;
        }

        // Merge exchange response into local record
        const updatedOrder: ExchangeOrder = {
          ...localOrder,
          status: finalStatus,
          externalId: exchangeOrder.externalId,
          txHash: exchangeOrder.txHash,
          filledAmount: exchangeOrder.filledAmount,
          filledPrice: exchangeOrder.filledPrice,
          fee: exchangeOrder.fee,
          feeAsset: exchangeOrder.feeAsset,
          updatedAt: Date.now(),
        };

        this.db.updateOrder(orderId, {
          status: finalStatus,
          externalId: exchangeOrder.externalId,
          txHash: exchangeOrder.txHash,
          filledAmount: exchangeOrder.filledAmount,
          filledPrice: exchangeOrder.filledPrice,
          fee: exchangeOrder.fee,
          feeAsset: exchangeOrder.feeAsset,
          updatedAt: updatedOrder.updatedAt,
        });

        this.logger.info(`Order ${orderId} placed successfully (status: ${finalStatus}, attempt: ${attempt + 1})`);
        return updatedOrder;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        this.logger.warn(`Order ${orderId} submission attempt ${attempt + 1}/${RETRY_MAX_ATTEMPTS} failed: ${lastError.message}`);

        if (attempt < RETRY_MAX_ATTEMPTS - 1) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
          await this.sleep(delay);
        }
      }
    }

    // All retries exhausted — transition to FAILED
    this.stateMachine.transition(orderId, 'pending', 'failed', localOrder);
    const failedOrder: ExchangeOrder = {
      ...localOrder,
      status: 'failed',
      updatedAt: Date.now(),
    };
    this.db.updateOrder(orderId, { status: 'failed', updatedAt: failedOrder.updatedAt });

    this.logger.error(`Order ${orderId} failed after ${RETRY_MAX_ATTEMPTS} attempts: ${lastError?.message}`);
    return failedOrder;
  }

  // ---------------------------------------------------------------------------
  // v3: Polling for open orders
  // ---------------------------------------------------------------------------

  /**
   * Start polling open orders (submitted/partial) every 5 seconds.
   * For each non-terminal order, queries the exchange for current status
   * and updates the local state if it has changed.
   */
  startPolling(): void {
    if (this.pollTimer) return;
    if (!this.adapter || !this.db || !this.stateMachine) {
      throw new Error('OrderManager v3 deps required for polling');
    }

    this.logger.info('Order polling started (interval: 5s)');
    this.pollTimer = setInterval(() => {
      this.pollOpenOrders().catch(err => {
        this.logger.error(`Order polling error: ${err}`);
      });
    }, POLL_INTERVAL_MS);
  }

  /**
   * Stop polling open orders.
   */
  stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      this.logger.info('Order polling stopped');
    }
  }

  /**
   * Poll all non-terminal orders and update their status from the exchange.
   */
  async pollOpenOrders(): Promise<void> {
    if (!this.adapter || !this.db || !this.stateMachine) return;

    const openOrders = this.db.getOrdersByStatus(['submitted', 'partial']);
    if (openOrders.length === 0) return;

    for (const order of openOrders) {
      try {
        const queryId = order.externalId ?? order.id;
        const exchangeStatus = await this.adapter.getOrderStatus(queryId);
        const newStatus = exchangeStatus.status as OrderStatus;

        if (newStatus !== order.status) {
          if (this.stateMachine.canTransition(order.status as OrderStatus, newStatus)) {
            this.stateMachine.transition(order.id, order.status as OrderStatus, newStatus, {
              ...order,
              ...exchangeStatus,
            });

            this.db.updateOrder(order.id, {
              status: newStatus,
              filledAmount: exchangeStatus.filledAmount,
              filledPrice: exchangeStatus.filledPrice,
              fee: exchangeStatus.fee,
              feeAsset: exchangeStatus.feeAsset,
              updatedAt: Date.now(),
            });

            this.logger.info(`Order ${order.id} polled: ${order.status} -> ${newStatus}`);
          } else {
            this.logger.warn(`Order ${order.id}: cannot transition ${order.status} -> ${newStatus}, skipping`);
          }
        }
      } catch (err) {
        this.logger.error(`Failed to poll order ${order.id}: ${err}`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Legacy: executeBuy / executeSell (unchanged for backward compatibility)
  // ---------------------------------------------------------------------------

  /**
   * Execute a BUY order (legacy path for trading-engine.ts).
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
   * Execute a SELL order (legacy path for trading-engine.ts).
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
   * Live trade execution (legacy).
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

      const amountIn = trade.side === 'BUY'
        ? ethers.parseUnits((trade.amount * trade.price).toFixed(decimalsIn), decimalsIn)
        : ethers.parseUnits(trade.amount.toFixed(decimalsIn), decimalsIn);

      const quote = await adapter.getQuote(tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut);

      if (quote.priceImpact > request.maxSlippage) {
        this.logger.warn(`Slippage too high for ${request.pair}: ${quote.priceImpact.toFixed(2)}% > ${request.maxSlippage}%`);
        updateTradeStatus(trade.id, 'failed');
        return null;
      }

      const slippageFactor = BigInt(Math.floor((1 - request.maxSlippage / 100) * 10000));
      const minAmountOut = (quote.outputAmount * slippageFactor) / 10000n;

      const tx = await adapter.swap(tokenIn, tokenOut, amountIn, minAmountOut);

      trade.txHash = tx.hash;
      trade.status = 'pending';
      updateTradeStatus(trade.id, 'pending', tx.hash);

      this.logger.info(`TX submitted: ${tx.hash}`);

      const receipt = await tx.wait();
      if (receipt && receipt.status === 1) {
        trade.status = 'confirmed';
        trade.gasUsed = Number(receipt.gasUsed);
        trade.gasPrice = receipt.gasPrice ? Number(ethers.formatUnits(receipt.gasPrice, 'gwei')) : undefined;
        updateTradeStatus(trade.id, 'confirmed');

        this.logger.info(`Trade confirmed: ${trade.id} (TX: ${tx.hash})`);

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
   * Paper trade execution (legacy).
   */
  private async executePaperTrade(trade: Trade, request: OrderRequest): Promise<Trade | null> {
    const simulatedPrice = this.priceFeed.simulateSwapPrice(request.pair, trade.side, trade.amount);
    if (!simulatedPrice) {
      updateTradeStatus(trade.id, 'failed');
      return null;
    }

    trade.price = simulatedPrice;
    trade.valueUSD = trade.amount * simulatedPrice;
    trade.fee = trade.valueUSD * 0.003;
    trade.feeToken = 'USD';
    trade.txHash = `paper_${trade.id}`;
    trade.status = 'confirmed';
    trade.slippage = Math.abs(simulatedPrice - request.signal.price) / request.signal.price * 100;

    insertTrade(trade);

    this.logger.info(`[PAPER] ${trade.side} ${trade.amount.toFixed(6)} @ $${trade.price.toFixed(2)} = $${trade.valueUSD.toFixed(2)} (slippage: ${trade.slippage?.toFixed(3)}%)`);

    this.updatePosition(trade);
    this.riskManager.recordTrade(trade.pair);

    return trade;
  }

  /**
   * Update position based on a trade (legacy).
   */
  private updatePosition(trade: Trade): void {
    const existingPosition = getPositionByPair(trade.pair);

    if (trade.side === 'BUY') {
      if (existingPosition) {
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
        closePosition(existingPosition.id);
        this.logger.info(`Position closed: ${trade.pair}, PnL: $${((trade.price - existingPosition.entryPrice) * existingPosition.amount).toFixed(2)}`);
      } else {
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

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
