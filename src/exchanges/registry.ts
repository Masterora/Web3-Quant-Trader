import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { IDexAdapter } from '../dex/dex-interface';
import { IUnifiedExchangeAdapter, UnifiedExchangeFactory } from './interfaces';

/**
 * Generalized exchange adapter interface.
 * Extends DEX interface with type marker and optional capabilities.
 * This will serve as the base for both DEX and CEX adapters in v2.
 */
export interface IExchangeAdapter extends IDexAdapter {
  readonly type: 'dex' | 'cex';
}

/**
 * Exchange adapter factory function signature.
 */
export type ExchangeAdapterFactory = (
  network: string,
  provider: ethers.Provider,
  signer?: ethers.Wallet,
  config?: Record<string, any>,
) => IExchangeAdapter;

/**
 * Exchange Registry - Plugin-based exchange adapter management.
 *
 * Supports two factory types:
 * 1. Legacy `ExchangeAdapterFactory` (network + provider based) via register()/create()
 * 2. Unified `UnifiedExchangeFactory` (config-only) via registerUnified()/createUnified()
 *
 * Both coexist; existing code continues to work while new code can use the unified path.
 */
export class ExchangeRegistry {
  private factories = new Map<string, ExchangeAdapterFactory>();
  private unifiedFactories = new Map<string, UnifiedExchangeFactory>();
  private logger = getLogger();

  // ---------------------------------------------------------------------------
  // Legacy factory methods
  // ---------------------------------------------------------------------------

  /**
   * Register an exchange adapter factory by DEX/CEX type name.
   * @param name - e.g., 'uniswap_v2', 'uniswap_v3', 'binance'
   * @param factory - Factory function to create the adapter
   */
  register(name: string, factory: ExchangeAdapterFactory): void {
    this.factories.set(name, factory);
    this.logger.debug(`Exchange adapter registered: ${name}`);
  }

  /**
   * Create an exchange adapter by name.
   */
  create(
    name: string,
    network: string,
    provider: ethers.Provider,
    signer?: ethers.Wallet,
    config?: Record<string, any>,
  ): IExchangeAdapter {
    const factory = this.factories.get(name);
    if (!factory) {
      throw new Error(`Unknown exchange adapter: ${name}. Available: ${this.list().join(', ')}`);
    }
    return factory(network, provider, signer, config);
  }

  // ---------------------------------------------------------------------------
  // Unified factory methods (v3)
  // ---------------------------------------------------------------------------

  /**
   * Register a unified exchange adapter factory.
   * @param name - e.g., 'binance', 'uniswap_v2', 'jupiter'
   * @param factory - Factory function that takes a config and returns IUnifiedExchangeAdapter
   */
  registerUnified(name: string, factory: UnifiedExchangeFactory): void {
    this.unifiedFactories.set(name, factory);
    this.logger.debug(`Unified exchange adapter registered: ${name}`);
  }

  /**
   * Create a unified exchange adapter by name.
   */
  createUnified(name: string, config: Record<string, any>): IUnifiedExchangeAdapter {
    const factory = this.unifiedFactories.get(name);
    if (!factory) {
      throw new Error(
        `Unknown unified exchange adapter: ${name}. Available: ${this.listUnified().join(', ')}`,
      );
    }
    return factory(config);
  }

  /**
   * List all registered unified adapter names.
   */
  listUnified(): string[] {
    return Array.from(this.unifiedFactories.keys());
  }

  /**
   * Check if a unified adapter is registered.
   */
  hasUnified(name: string): boolean {
    return this.unifiedFactories.has(name);
  }

  // ---------------------------------------------------------------------------
  // Common methods
  // ---------------------------------------------------------------------------

  /**
   * List all registered adapter names (legacy).
   */
  list(): string[] {
    return Array.from(this.factories.keys());
  }

  /**
   * Check if an adapter is registered (legacy).
   */
  has(name: string): boolean {
    return this.factories.has(name);
  }

  /**
   * Reset (for testing). Clears both legacy and unified registrations.
   */
  reset(): void {
    this.factories.clear();
    this.unifiedFactories.clear();
  }
}
