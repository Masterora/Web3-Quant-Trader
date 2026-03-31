import fs from 'fs';

export interface LeaderLease {
  instanceId: string;
  acquiredAt: number;
  expiresAt: number;
}

export class LeaderElection {
  private lockPath: string;
  private instanceId: string;
  private leaseMs: number;
  private _isLeader: boolean = false;

  constructor(lockPath: string, instanceId: string, leaseMs: number = 30000) {
    this.lockPath = lockPath;
    this.instanceId = instanceId;
    this.leaseMs = leaseMs;
  }

  tryBecomeLeader(): boolean {
    const now = Date.now();

    // Check if there's an existing valid lease
    const current = this.readLease();
    if (current && current.expiresAt > now && current.instanceId !== this.instanceId) {
      this._isLeader = false;
      return false;
    }

    // Try to acquire
    const lease: LeaderLease = {
      instanceId: this.instanceId,
      acquiredAt: now,
      expiresAt: now + this.leaseMs,
    };

    try {
      fs.writeFileSync(this.lockPath, JSON.stringify(lease), 'utf-8');

      // Re-read to verify we won (basic guard against race)
      const verify = this.readLease();
      if (verify && verify.instanceId === this.instanceId) {
        this._isLeader = true;
        return true;
      }
    } catch {
      // Write failed
    }

    this._isLeader = false;
    return false;
  }

  renewLease(): boolean {
    if (!this._isLeader) return false;
    const current = this.readLease();
    if (!current || current.instanceId !== this.instanceId) {
      this._isLeader = false;
      return false;
    }

    const lease: LeaderLease = {
      instanceId: this.instanceId,
      acquiredAt: current.acquiredAt,
      expiresAt: Date.now() + this.leaseMs,
    };

    try {
      fs.writeFileSync(this.lockPath, JSON.stringify(lease), 'utf-8');
      return true;
    } catch {
      this._isLeader = false;
      return false;
    }
  }

  resign(): void {
    if (!this._isLeader) return;
    try {
      fs.unlinkSync(this.lockPath);
    } catch { /* ignore */ }
    this._isLeader = false;
  }

  isLeader(): boolean {
    return this._isLeader;
  }

  getLeaderId(): string | null {
    const lease = this.readLease();
    if (!lease || lease.expiresAt < Date.now()) return null;
    return lease.instanceId;
  }

  private readLease(): LeaderLease | null {
    try {
      const data = fs.readFileSync(this.lockPath, 'utf-8');
      return JSON.parse(data);
    } catch {
      return null;
    }
  }
}
