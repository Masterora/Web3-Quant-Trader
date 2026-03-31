import { SharedState } from './shared-state';
import { LeaderElection } from './leader-election';
import { StrategySharder } from './strategy-sharder';

export interface ClusterConfig {
  enabled: boolean;
  instanceId: string;
  stateDir: string;       // default: './data/cluster'
  leaseMs: number;        // default: 30000
  syncIntervalMs: number; // default: 5000
  shardMethod: 'hash' | 'roundRobin';
}

export const DEFAULT_CLUSTER_CONFIG: ClusterConfig = {
  enabled: false,
  instanceId: `instance_${Date.now()}`,
  stateDir: './data/cluster',
  leaseMs: 30000,
  syncIntervalMs: 5000,
  shardMethod: 'hash',
};

export class ClusterManager {
  private config: ClusterConfig;
  private sharedState: SharedState;
  private leaderElection: LeaderElection;
  private sharder: StrategySharder;
  private syncTimer: NodeJS.Timeout | null = null;
  private _running: boolean = false;

  constructor(config?: Partial<ClusterConfig>) {
    this.config = { ...DEFAULT_CLUSTER_CONFIG, ...config };
    this.sharedState = new SharedState(this.config.stateDir, this.config.instanceId);
    this.leaderElection = new LeaderElection(
      `${this.config.stateDir}/leader.lock`,
      this.config.instanceId,
      this.config.leaseMs,
    );
    this.sharder = new StrategySharder();
  }

  start(): void {
    if (this._running) return;
    this._running = true;

    // Register this instance
    this.sharedState.write(`peer_${this.config.instanceId}`, {
      instanceId: this.config.instanceId,
      startedAt: Date.now(),
      lastSeen: Date.now(),
    });

    // Try to become leader
    this.leaderElection.tryBecomeLeader();

    // Start sync loop
    this.syncTimer = setInterval(() => {
      this.sync();
    }, this.config.syncIntervalMs);
  }

  stop(): void {
    if (!this._running) return;
    this._running = false;

    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }

    // Resign leadership and remove peer entry
    this.leaderElection.resign();
    this.sharedState.delete(`peer_${this.config.instanceId}`);
  }

  private sync(): void {
    // Update heartbeat
    this.sharedState.write(`peer_${this.config.instanceId}`, {
      instanceId: this.config.instanceId,
      startedAt: Date.now(),
      lastSeen: Date.now(),
    });

    // Renew or try to acquire leadership
    if (this.leaderElection.isLeader()) {
      this.leaderElection.renewLease();
    } else {
      this.leaderElection.tryBecomeLeader();
    }
  }

  isLeader(): boolean {
    return this.leaderElection.isLeader();
  }

  getInstanceId(): string {
    return this.config.instanceId;
  }

  getActivePeers(): string[] {
    const entries = this.sharedState.list();
    const now = Date.now();
    const peerTimeout = this.config.leaseMs * 2;
    return entries
      .filter(e => e.key.startsWith('peer_') && (now - e.updatedAt) < peerTimeout)
      .map(e => e.value?.instanceId ?? e.key.replace('peer_', ''));
  }

  getMyPairs(allPairs: string[]): string[] {
    const peers = this.getActivePeers();
    if (peers.length === 0) return allPairs;
    return this.sharder.getMyPairs(allPairs, peers, this.config.instanceId, this.config.shardMethod);
  }

  isRunning(): boolean {
    return this._running;
  }

  getSharedState(): SharedState {
    return this.sharedState;
  }
}
