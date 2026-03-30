import { getLogger } from '../utils/logger';
import { BaseStrategy } from './base-strategy';

/**
 * Strategy Registry - Plugin-based strategy management.
 * Strategies register themselves via factory functions.
 * The engine looks up strategies by name from this registry.
 */
export class StrategyRegistry {
  private factories = new Map<string, () => BaseStrategy>();
  private instances = new Map<string, BaseStrategy>();
  private logger = getLogger();

  /**
   * Register a strategy factory by name.
   */
  register(name: string, factory: () => BaseStrategy): void {
    this.factories.set(name, factory);
    this.logger.debug(`Strategy registered: ${name}`);
  }

  /**
   * Create (or return cached) strategy instance by name.
   */
  get(name: string): BaseStrategy {
    const existing = this.instances.get(name);
    if (existing) return existing;

    const factory = this.factories.get(name);
    if (!factory) {
      throw new Error(`Unknown strategy: ${name}. Available: ${this.list().join(', ')}`);
    }

    const instance = factory();
    this.instances.set(name, instance);
    return instance;
  }

  /**
   * List all registered strategy names.
   */
  list(): string[] {
    return Array.from(this.factories.keys());
  }

  /**
   * Check if a strategy is registered.
   */
  has(name: string): boolean {
    return this.factories.has(name);
  }

  /**
   * Clear all cached instances (but keep registrations).
   */
  clearInstances(): void {
    this.instances.clear();
  }

  /**
   * Reset everything (for testing).
   */
  reset(): void {
    this.factories.clear();
    this.instances.clear();
  }
}
