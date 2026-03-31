import fs from 'fs';
import path from 'path';

export interface SharedStateEntry<T = any> {
  key: string;
  value: T;
  version: number;
  instanceId: string;
  updatedAt: number;
}

export class SharedState {
  private stateDir: string;
  private instanceId: string;

  constructor(stateDir: string, instanceId: string) {
    this.stateDir = stateDir;
    this.instanceId = instanceId;
    // Ensure state directory exists
    if (!fs.existsSync(stateDir)) {
      fs.mkdirSync(stateDir, { recursive: true });
    }
  }

  private filePath(key: string): string {
    // Sanitize key for filename
    const safe = key.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.stateDir, `${safe}.json`);
  }

  read<T>(key: string): SharedStateEntry<T> | null {
    const fp = this.filePath(key);
    try {
      const data = fs.readFileSync(fp, 'utf-8');
      return JSON.parse(data) as SharedStateEntry<T>;
    } catch {
      return null;
    }
  }

  write<T>(key: string, value: T): SharedStateEntry<T> {
    const existing = this.read<T>(key);
    const entry: SharedStateEntry<T> = {
      key,
      value,
      version: (existing?.version ?? 0) + 1,
      instanceId: this.instanceId,
      updatedAt: Date.now(),
    };
    const fp = this.filePath(key);
    fs.writeFileSync(fp, JSON.stringify(entry), 'utf-8');
    return entry;
  }

  // Compare-and-swap: only write if version matches
  cas<T>(key: string, value: T, expectedVersion: number): boolean {
    const existing = this.read<T>(key);
    const currentVersion = existing?.version ?? 0;
    if (currentVersion !== expectedVersion) return false;
    this.write(key, value);
    return true;
  }

  delete(key: string): boolean {
    const fp = this.filePath(key);
    try {
      fs.unlinkSync(fp);
      return true;
    } catch {
      return false;
    }
  }

  list(): SharedStateEntry[] {
    try {
      const files = fs.readdirSync(this.stateDir).filter(f => f.endsWith('.json'));
      return files.map(f => {
        try {
          const data = fs.readFileSync(path.join(this.stateDir, f), 'utf-8');
          return JSON.parse(data) as SharedStateEntry;
        } catch {
          return null;
        }
      }).filter((e): e is SharedStateEntry => e !== null);
    } catch {
      return [];
    }
  }
}
