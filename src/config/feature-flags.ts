export type FlagValue = boolean | number | string | object;

export interface FeatureFlag {
  name: string;
  value: FlagValue;
  type: 'boolean' | 'percentage' | 'string' | 'json';
  description?: string;
  updatedAt: number;
}

export class FeatureFlagManager {
  private flags: Map<string, FeatureFlag> = new Map();
  private changeHandlers: Map<string, Set<(newValue: FlagValue, oldValue: FlagValue) => void>> = new Map();

  // Set a flag
  setFlag(name: string, value: FlagValue, type?: FeatureFlag['type'], description?: string): void {
    const old = this.flags.get(name);
    const flag: FeatureFlag = {
      name,
      value,
      type: type ?? this.inferType(value),
      description,
      updatedAt: Date.now(),
    };
    this.flags.set(name, flag);
    // Notify handlers if value changed
    if (old && old.value !== value) {
      const handlers = this.changeHandlers.get(name);
      if (handlers) {
        for (const handler of handlers) handler(value, old.value);
      }
    }
  }

  // Get flag value
  getValue(name: string): FlagValue | undefined {
    return this.flags.get(name)?.value;
  }

  // Check boolean flag
  isEnabled(name: string): boolean {
    const flag = this.flags.get(name);
    if (!flag) return false;
    if (flag.type === 'boolean') return flag.value === true;
    if (flag.type === 'percentage') return Math.random() * 100 < (flag.value as number);
    return false;
  }

  // Register change handler
  onChanged(name: string, handler: (newValue: FlagValue, oldValue: FlagValue) => void): () => void {
    if (!this.changeHandlers.has(name)) {
      this.changeHandlers.set(name, new Set());
    }
    this.changeHandlers.get(name)!.add(handler);
    // Return unsubscribe function
    return () => { this.changeHandlers.get(name)?.delete(handler); };
  }

  // Get all flags
  getAllFlags(): FeatureFlag[] {
    return Array.from(this.flags.values());
  }

  // Delete a flag
  deleteFlag(name: string): boolean {
    this.changeHandlers.delete(name);
    return this.flags.delete(name);
  }

  // Check if flag exists
  hasFlag(name: string): boolean {
    return this.flags.has(name);
  }

  // Get flag count
  getFlagCount(): number {
    return this.flags.size;
  }

  private inferType(value: FlagValue): FeatureFlag['type'] {
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return 'percentage';
    if (typeof value === 'string') return 'string';
    return 'json';
  }
}
