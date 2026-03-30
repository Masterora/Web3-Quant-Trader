import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { IDexAdapter } from '../dex/dex-interface';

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
 */
export class ExchangeRegistry {
  private factories = new Map<string, ExchangeAdapterFactory>();
  private logger = getLogger();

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

  /**
   * List all registered adapter names.
   */
  list(): string[] {
    return Array.from(this.factories.keys());
  }

  /**
   * Check if an adapter is registered.
   */
  has(name: string): boolean {
    return this.factories.has(name);
  }

  /**
   * Reset (for testing).
   */
  reset(): void {
    this.factories.clear();
  }
}
