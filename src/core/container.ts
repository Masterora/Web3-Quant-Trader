/**
 * Lightweight Dependency Injection Container
 *
 * A simple Map-based DI container with typed get/register.
 * Supports singleton and transient registrations.
 */
export class Container {
  private registry = new Map<symbol, {
    factory: () => any;
    instance?: any;
    singleton: boolean;
  }>();

  /**
   * Register a service factory.
   * @param token - Unique symbol identifying the service
   * @param factory - Factory function to create the service
   * @param singleton - If true (default), the factory is called once and cached
   */
  register<T>(token: symbol, factory: () => T, singleton = true): void {
    this.registry.set(token, { factory, singleton });
  }

  /**
   * Resolve a service by its token.
   * Throws if the token is not registered.
   */
  get<T>(token: symbol): T {
    const entry = this.registry.get(token);
    if (!entry) {
      throw new Error(`Service not registered: ${String(token)}`);
    }

    if (entry.singleton) {
      if (entry.instance === undefined) {
        entry.instance = entry.factory();
      }
      return entry.instance as T;
    }

    return entry.factory() as T;
  }

  /**
   * Check if a service is registered.
   */
  has(token: symbol): boolean {
    return this.registry.has(token);
  }

  /**
   * Resolve all registered services and return them as a Map.
   * Useful for diagnostics and integration tests.
   */
  resolveAll(): Map<symbol, any> {
    const result = new Map<symbol, any>();
    for (const token of this.registry.keys()) {
      result.set(token, this.get(token));
    }
    return result;
  }

  /**
   * Reset all registrations and cached instances (for testing).
   */
  reset(): void {
    this.registry.clear();
  }

  /**
   * Clear cached singleton instance without removing registration.
   * Next get() will re-create the instance.
   */
  clearInstance(token: symbol): void {
    const entry = this.registry.get(token);
    if (entry) {
      delete entry.instance;
    }
  }
}

/**
 * Global container instance.
 */
export const container = new Container();
