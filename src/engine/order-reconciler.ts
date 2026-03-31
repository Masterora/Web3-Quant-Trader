import { getLogger } from '../utils/logger';
import { OrderStateMachine } from './order-state-machine';
import type { OrderStatus } from './order-state-machine';
import type { IUnifiedExchangeAdapter, ExchangeOrder } from '../exchanges/interfaces';
import type { IDatabase } from '../data/db/interface';
import { EventBus } from '../core/event-bus';

/**
 * Order Reconciler — on startup, reconciles local order state against the
 * exchange to ensure consistency.
 *
 * For every non-terminal order in the database (submitted, partial), it queries
 * the exchange for the actual current status and updates the local record if
 * they differ.
 */
export class OrderReconciler {
  private adapter: IUnifiedExchangeAdapter;
  private db: IDatabase;
  private stateMachine: OrderStateMachine;
  private logger = getLogger();

  constructor(adapter: IUnifiedExchangeAdapter, db: IDatabase, eventBus: EventBus) {
    this.adapter = adapter;
    this.db = db;
    this.stateMachine = new OrderStateMachine(eventBus);
  }

  /**
   * Reconcile all non-terminal orders against the exchange.
   *
   * Fetches orders with status 'submitted' or 'partial' from the database,
   * queries the exchange for their current status, and updates the local
   * state to match.
   *
   * @returns The number of orders that were updated.
   */
  async reconcile(): Promise<number> {
    const nonTerminalStatuses: OrderStatus[] = ['submitted', 'partial'];
    const staleOrders = this.db.getOrdersByStatus(nonTerminalStatuses);

    if (staleOrders.length === 0) {
      this.logger.info('Reconciliation: no open orders to reconcile');
      return 0;
    }

    this.logger.info(`Reconciliation: checking ${staleOrders.length} open order(s) against exchange`);
    let updatedCount = 0;

    for (const order of staleOrders) {
      try {
        const queryId = order.externalId ?? order.id;
        const exchangeOrder = await this.adapter.getOrderStatus(queryId);
        const exchangeStatus = exchangeOrder.status as OrderStatus;

        if (exchangeStatus === order.status) {
          // Status matches — update fill amounts if they differ
          if (exchangeOrder.filledAmount !== order.filledAmount) {
            this.db.updateOrder(order.id, {
              filledAmount: exchangeOrder.filledAmount,
              filledPrice: exchangeOrder.filledPrice,
              fee: exchangeOrder.fee,
              feeAsset: exchangeOrder.feeAsset,
              updatedAt: Date.now(),
            });
            this.logger.info(
              `Reconciliation: order ${order.id} fill updated (${order.filledAmount} -> ${exchangeOrder.filledAmount})`
            );
            updatedCount++;
          }
          continue;
        }

        // Status differs — log the discrepancy and update
        this.logger.warn(
          `Reconciliation discrepancy: order ${order.id} local=${order.status} exchange=${exchangeStatus}`
        );

        if (this.stateMachine.canTransition(order.status as OrderStatus, exchangeStatus)) {
          this.stateMachine.transition(order.id, order.status as OrderStatus, exchangeStatus, {
            ...order,
            ...exchangeOrder,
            id: order.id, // keep local ID
          });

          this.db.updateOrder(order.id, {
            status: exchangeStatus,
            filledAmount: exchangeOrder.filledAmount,
            filledPrice: exchangeOrder.filledPrice,
            fee: exchangeOrder.fee,
            feeAsset: exchangeOrder.feeAsset,
            updatedAt: Date.now(),
          });

          this.logger.info(
            `Reconciliation: order ${order.id} updated ${order.status} -> ${exchangeStatus}`
          );
          updatedCount++;
        } else {
          this.logger.error(
            `Reconciliation: cannot transition order ${order.id} from ${order.status} to ${exchangeStatus} — manual intervention required`
          );
        }
      } catch (err) {
        this.logger.error(`Reconciliation: failed to check order ${order.id}: ${err}`);
      }
    }

    this.logger.info(`Reconciliation complete: ${updatedCount}/${staleOrders.length} order(s) updated`);
    return updatedCount;
  }
}
