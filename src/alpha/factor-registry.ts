import { IAlphaFactor, FactorCategory } from './factor';

/**
 * Registry for managing alpha factors.
 * Provides registration, lookup, and filtering by category.
 */
export class FactorRegistry {
  private factors: Map<string, IAlphaFactor> = new Map();

  /**
   * Register a factor. Overwrites any existing factor with the same name.
   */
  register(factor: IAlphaFactor): void {
    this.factors.set(factor.name, factor);
  }

  /**
   * Get a factor by name.
   */
  get(name: string): IAlphaFactor | undefined {
    return this.factors.get(name);
  }

  /**
   * Get all registered factors.
   */
  getAll(): IAlphaFactor[] {
    return Array.from(this.factors.values());
  }

  /**
   * Get all factors in a specific category.
   */
  getByCategory(category: FactorCategory): IAlphaFactor[] {
    return this.getAll().filter(f => f.category === category);
  }

  /**
   * Check if a factor with the given name is registered.
   */
  has(name: string): boolean {
    return this.factors.has(name);
  }

  /**
   * Remove a factor by name. Returns true if removed, false if not found.
   */
  remove(name: string): boolean {
    return this.factors.delete(name);
  }

  /**
   * Remove all registered factors.
   */
  clear(): void {
    this.factors.clear();
  }
}
