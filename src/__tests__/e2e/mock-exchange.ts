/**
 * Mock Exchange Adapter for E2E integration tests.
 * Simulates order execution with configurable latency, failure rate, and slippage.
 * Does NOT implement IUnifiedExchangeAdapter — intentionally simplified for E2E tests.
 */

export interface MockExchangeConfig {
  latencyMs?: number;       // simulated execution delay, default 0
  failureRate?: number;     // 0-1, chance of order failing, default 0
  slippageBps?: number;     // slippage in basis points, default 0
  initialBalances?: Record<string, number>; // e.g., { USDT: 10000, BTC: 0 }
}

export interface MockOrder {
  orderId: string;
  pair: string;
  side: 'BUY' | 'SELL';
  amount: number;
  price: number;
  type: string;
  status: 'filled' | 'failed' | 'cancelled' | 'pending';
  filledPrice: number;
  filledAmount: number;
  timestamp: number;
}

export interface MockFill {
  orderId: string;
  pair: string;
  side: 'BUY' | 'SELL';
  amount: number;
  price: number;
  timestamp: number;
}

type RequiredConfig = Required<MockExchangeConfig>;

export class MockExchangeAdapter {
  private balances: Record<string, number>;
  private orders: MockOrder[];
  private fills: MockFill[];
  private config: RequiredConfig;
  private orderIdCounter: number;

  constructor(config?: MockExchangeConfig) {
    this.config = {
      latencyMs: config?.latencyMs ?? 0,
      failureRate: config?.failureRate ?? 0,
      slippageBps: config?.slippageBps ?? 0,
      initialBalances: config?.initialBalances ?? { USDT: 10000 },
    };
    this.balances = { ...this.config.initialBalances };
    this.orders = [];
    this.fills = [];
    this.orderIdCounter = 0;
  }

  async getBalance(asset: string): Promise<number> {
    return this.balances[asset] ?? 0;
  }

  async placeOrder(params: {
    pair: string;
    side: 'BUY' | 'SELL';
    amount: number;
    price: number;
    type?: string;
  }): Promise<{ orderId: string; status: string; filledPrice: number; filledAmount: number }> {
    // Apply latency if configured
    if (this.config.latencyMs > 0) {
      await new Promise<void>(resolve => setTimeout(resolve, this.config.latencyMs));
    }

    this.orderIdCounter++;
    const orderId = `order-${this.orderIdCounter}`;

    // Check failure rate -- randomly fail
    if (this.config.failureRate > 0 && Math.random() < this.config.failureRate) {
      const failedOrder: MockOrder = {
        orderId,
        pair: params.pair,
        side: params.side,
        amount: params.amount,
        price: params.price,
        type: params.type ?? 'MARKET',
        status: 'failed',
        filledPrice: 0,
        filledAmount: 0,
        timestamp: Date.now(),
      };
      this.orders.push(failedOrder);
      return { orderId, status: 'failed', filledPrice: 0, filledAmount: 0 };
    }

    // Apply slippage to price
    const slippageMultiplier = this.config.slippageBps / 10000;
    let filledPrice: number;
    if (params.side === 'BUY') {
      // Buying: price goes up by slippage
      filledPrice = params.price * (1 + slippageMultiplier);
    } else {
      // Selling: price goes down by slippage
      filledPrice = params.price * (1 - slippageMultiplier);
    }

    // Parse pair to get base and quote assets (e.g., "BTC/USDT" -> "BTC", "USDT")
    const [base, quote] = params.pair.split('/');

    // Update balances
    if (params.side === 'BUY') {
      const cost = filledPrice * params.amount;
      this.balances[quote] = (this.balances[quote] ?? 0) - cost;
      this.balances[base] = (this.balances[base] ?? 0) + params.amount;
    } else {
      const proceeds = filledPrice * params.amount;
      this.balances[base] = (this.balances[base] ?? 0) - params.amount;
      this.balances[quote] = (this.balances[quote] ?? 0) + proceeds;
    }

    const order: MockOrder = {
      orderId,
      pair: params.pair,
      side: params.side,
      amount: params.amount,
      price: params.price,
      type: params.type ?? 'MARKET',
      status: 'filled',
      filledPrice,
      filledAmount: params.amount,
      timestamp: Date.now(),
    };
    this.orders.push(order);

    const fill: MockFill = {
      orderId,
      pair: params.pair,
      side: params.side,
      amount: params.amount,
      price: filledPrice,
      timestamp: Date.now(),
    };
    this.fills.push(fill);

    return { orderId, status: 'filled', filledPrice, filledAmount: params.amount };
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    const order = this.orders.find(o => o.orderId === orderId);
    if (order && order.status === 'pending') {
      order.status = 'cancelled';
      return true;
    }
    // Also allow cancelling filled orders for testing flexibility
    if (order) {
      order.status = 'cancelled';
      return true;
    }
    return false;
  }

  getOrders(): MockOrder[] {
    return [...this.orders];
  }

  getFills(): MockFill[] {
    return [...this.fills];
  }

  getBalances(): Record<string, number> {
    return { ...this.balances };
  }

  // --- Control methods for testing ---

  setBalance(asset: string, amount: number): void {
    this.balances[asset] = amount;
  }

  reset(): void {
    this.balances = { ...this.config.initialBalances };
    this.orders = [];
    this.fills = [];
    this.orderIdCounter = 0;
  }
}
