import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SharedState } from '../cluster/shared-state';
import { LeaderElection } from '../cluster/leader-election';
import { StrategySharder } from '../cluster/strategy-sharder';
import { ClusterManager } from '../cluster/cluster-manager';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cluster-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ─── SharedState ────────────────────────────────────────────────────────────

describe('SharedState', () => {
  let state: SharedState;

  beforeEach(() => {
    state = new SharedState(path.join(tmpDir, 'state'), 'inst-1');
  });

  it('write/read: round-trip works', () => {
    state.write('key1', { foo: 'bar' });
    const entry = state.read<{ foo: string }>('key1');
    expect(entry).not.toBeNull();
    expect(entry!.key).toBe('key1');
    expect(entry!.value).toEqual({ foo: 'bar' });
    expect(entry!.instanceId).toBe('inst-1');
    expect(entry!.version).toBe(1);
    expect(entry!.updatedAt).toBeGreaterThan(0);
  });

  it('read: non-existent key returns null', () => {
    const entry = state.read('nonexistent');
    expect(entry).toBeNull();
  });

  it('write: increments version on successive writes', () => {
    state.write('vkey', 'v1');
    state.write('vkey', 'v2');
    state.write('vkey', 'v3');
    const entry = state.read('vkey');
    expect(entry!.version).toBe(3);
    expect(entry!.value).toBe('v3');
  });

  it('cas: succeeds with correct version', () => {
    state.write('caskey', 'initial');
    const ok = state.cas('caskey', 'updated', 1);
    expect(ok).toBe(true);
    const entry = state.read('caskey');
    expect(entry!.value).toBe('updated');
    expect(entry!.version).toBe(2);
  });

  it('cas: fails with wrong version', () => {
    state.write('caskey', 'initial');
    const ok = state.cas('caskey', 'updated', 999);
    expect(ok).toBe(false);
    const entry = state.read('caskey');
    expect(entry!.value).toBe('initial');
    expect(entry!.version).toBe(1);
  });

  it('cas: succeeds on new key with expected version 0', () => {
    const ok = state.cas('newkey', 'first', 0);
    expect(ok).toBe(true);
    const entry = state.read('newkey');
    expect(entry!.value).toBe('first');
    expect(entry!.version).toBe(1);
  });

  it('delete: removes key and returns true', () => {
    state.write('delkey', 'val');
    const ok = state.delete('delkey');
    expect(ok).toBe(true);
    expect(state.read('delkey')).toBeNull();
  });

  it('delete: non-existent key returns false', () => {
    const ok = state.delete('nope');
    expect(ok).toBe(false);
  });

  it('list: returns all entries', () => {
    state.write('a', 1);
    state.write('b', 2);
    state.write('c', 3);
    const entries = state.list();
    expect(entries).toHaveLength(3);
    const keys = entries.map(e => e.key).sort();
    expect(keys).toEqual(['a', 'b', 'c']);
  });

  it('list: empty directory returns empty array', () => {
    const entries = state.list();
    expect(entries).toEqual([]);
  });

  it('sanitizes special characters in keys', () => {
    state.write('my/key:with.special', 'val');
    const entry = state.read('my/key:with.special');
    expect(entry).not.toBeNull();
    expect(entry!.value).toBe('val');
  });
});

// ─── LeaderElection ─────────────────────────────────────────────────────────

describe('LeaderElection', () => {
  let lockPath: string;

  beforeEach(() => {
    lockPath = path.join(tmpDir, 'leader.lock');
  });

  it('tryBecomeLeader: first instance becomes leader', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    const ok = le.tryBecomeLeader();
    expect(ok).toBe(true);
    expect(le.isLeader()).toBe(true);
  });

  it('tryBecomeLeader: second instance cannot become leader while first has valid lease', () => {
    const le1 = new LeaderElection(lockPath, 'inst-A', 30000);
    const le2 = new LeaderElection(lockPath, 'inst-B', 30000);
    le1.tryBecomeLeader();
    const ok = le2.tryBecomeLeader();
    expect(ok).toBe(false);
    expect(le2.isLeader()).toBe(false);
  });

  it('isLeader: true after acquiring leadership', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    expect(le.isLeader()).toBe(false);
    le.tryBecomeLeader();
    expect(le.isLeader()).toBe(true);
  });

  it('renewLease: extends lease for current leader', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    le.tryBecomeLeader();
    const ok = le.renewLease();
    expect(ok).toBe(true);
    expect(le.isLeader()).toBe(true);
  });

  it('renewLease: fails if not leader', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    const ok = le.renewLease();
    expect(ok).toBe(false);
  });

  it('resign: clears leadership', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    le.tryBecomeLeader();
    expect(le.isLeader()).toBe(true);
    le.resign();
    expect(le.isLeader()).toBe(false);
  });

  it('resign: allows another instance to become leader', () => {
    const le1 = new LeaderElection(lockPath, 'inst-A', 30000);
    const le2 = new LeaderElection(lockPath, 'inst-B', 30000);
    le1.tryBecomeLeader();
    le1.resign();
    const ok = le2.tryBecomeLeader();
    expect(ok).toBe(true);
    expect(le2.isLeader()).toBe(true);
  });

  it('getLeaderId: returns current leader id', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    le.tryBecomeLeader();
    expect(le.getLeaderId()).toBe('inst-A');
  });

  it('getLeaderId: returns null when no leader', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 30000);
    expect(le.getLeaderId()).toBeNull();
  });

  it('getLeaderId: returns null when lease expired', () => {
    const le = new LeaderElection(lockPath, 'inst-A', 1); // 1ms lease
    le.tryBecomeLeader();
    // Wait a tiny bit for expiry
    const start = Date.now();
    while (Date.now() - start < 5) { /* busy wait */ }
    // Another instance reading the lease should see it as expired
    const le2 = new LeaderElection(lockPath, 'inst-B', 30000);
    expect(le2.getLeaderId()).toBeNull();
  });

  it('tryBecomeLeader: succeeds when existing lease is expired', () => {
    const le1 = new LeaderElection(lockPath, 'inst-A', 1); // 1ms lease
    le1.tryBecomeLeader();
    const start = Date.now();
    while (Date.now() - start < 5) { /* busy wait */ }
    const le2 = new LeaderElection(lockPath, 'inst-B', 30000);
    const ok = le2.tryBecomeLeader();
    expect(ok).toBe(true);
    expect(le2.isLeader()).toBe(true);
  });
});

// ─── StrategySharder ────────────────────────────────────────────────────────

describe('StrategySharder', () => {
  let sharder: StrategySharder;

  beforeEach(() => {
    sharder = new StrategySharder();
  });

  it('assignPairs: hash method distributes pairs across instances', () => {
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'DOGE/USDT', 'ADA/USDT', 'XRP/USDT'];
    const instances = ['inst-A', 'inst-B', 'inst-C'];
    const assignments = sharder.assignPairs(pairs, instances, 'hash');

    expect(assignments).toHaveLength(3);
    // All pairs should be assigned
    const allAssigned = assignments.flatMap(a => a.pairs);
    expect(allAssigned.sort()).toEqual([...pairs].sort());
    // Each assignment should have the correct instanceId
    for (const a of assignments) {
      expect(instances).toContain(a.instanceId);
    }
  });

  it('assignPairs: roundRobin distributes evenly', () => {
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'DOGE/USDT', 'ADA/USDT', 'XRP/USDT'];
    const instances = ['inst-A', 'inst-B', 'inst-C'];
    const assignments = sharder.assignPairs(pairs, instances, 'roundRobin');

    expect(assignments).toHaveLength(3);
    // With 6 pairs and 3 instances, each should get exactly 2
    for (const a of assignments) {
      expect(a.pairs).toHaveLength(2);
    }
    // Verify round-robin order
    expect(assignments[0].pairs).toEqual(['BTC/USDT', 'DOGE/USDT']);
    expect(assignments[1].pairs).toEqual(['ETH/USDT', 'ADA/USDT']);
    expect(assignments[2].pairs).toEqual(['SOL/USDT', 'XRP/USDT']);
  });

  it('assignPairs: empty instances returns empty result', () => {
    const result = sharder.assignPairs(['BTC/USDT'], [], 'hash');
    expect(result).toEqual([]);
  });

  it('assignPairs: empty pairs returns empty pairs per instance', () => {
    const result = sharder.assignPairs([], ['inst-A', 'inst-B'], 'hash');
    expect(result).toHaveLength(2);
    for (const a of result) {
      expect(a.pairs).toEqual([]);
    }
  });

  it('assignPairs: single instance gets all pairs', () => {
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'];
    const result = sharder.assignPairs(pairs, ['inst-A'], 'hash');
    expect(result).toHaveLength(1);
    expect(result[0].pairs.sort()).toEqual([...pairs].sort());
  });

  it('getMyPairs: returns correct shard for instance', () => {
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'DOGE/USDT'];
    const instances = ['inst-A', 'inst-B'];
    const myPairs = sharder.getMyPairs(pairs, instances, 'inst-A', 'roundRobin');
    // Round-robin: inst-A gets index 0, 2
    expect(myPairs).toEqual(['BTC/USDT', 'SOL/USDT']);
  });

  it('getMyPairs: returns empty array for unknown instance', () => {
    const pairs = ['BTC/USDT', 'ETH/USDT'];
    const instances = ['inst-A', 'inst-B'];
    const myPairs = sharder.getMyPairs(pairs, instances, 'inst-C', 'hash');
    expect(myPairs).toEqual([]);
  });

  it('hash: deterministic — same pair always maps to same shard', () => {
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'];
    const instances = ['inst-A', 'inst-B', 'inst-C'];
    const run1 = sharder.assignPairs(pairs, instances, 'hash');
    const run2 = sharder.assignPairs(pairs, instances, 'hash');
    expect(run1).toEqual(run2);
  });
});

// ─── ClusterManager ─────────────────────────────────────────────────────────

describe('ClusterManager', () => {
  it('start: registers peer in shared state', () => {
    const stateDir = path.join(tmpDir, 'cm-state');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000, // long interval so sync doesn't fire during test
    });
    cm.start();
    try {
      const ss = cm.getSharedState();
      const entry = ss.read<{ instanceId: string }>('peer_cm-1');
      expect(entry).not.toBeNull();
      expect(entry!.value.instanceId).toBe('cm-1');
    } finally {
      cm.stop();
    }
  });

  it('start: tries to become leader', () => {
    const stateDir = path.join(tmpDir, 'cm-leader');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
    });
    cm.start();
    try {
      expect(cm.isLeader()).toBe(true);
    } finally {
      cm.stop();
    }
  });

  it('stop: removes peer and resigns leadership', () => {
    const stateDir = path.join(tmpDir, 'cm-stop');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
    });
    cm.start();
    expect(cm.isLeader()).toBe(true);
    cm.stop();
    expect(cm.isLeader()).toBe(false);
    expect(cm.isRunning()).toBe(false);
    // Peer entry should be removed
    const ss = cm.getSharedState();
    expect(ss.read('peer_cm-1')).toBeNull();
  });

  it('getActivePeers: returns registered peers', () => {
    const stateDir = path.join(tmpDir, 'cm-peers');
    const cm1 = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
    });
    const cm2 = new ClusterManager({
      instanceId: 'cm-2',
      stateDir,
      syncIntervalMs: 60000,
    });
    cm1.start();
    cm2.start();
    try {
      const peers = cm1.getActivePeers();
      expect(peers).toContain('cm-1');
      expect(peers).toContain('cm-2');
      expect(peers).toHaveLength(2);
    } finally {
      cm1.stop();
      cm2.stop();
    }
  });

  it('getMyPairs: returns sharded pairs', () => {
    const stateDir = path.join(tmpDir, 'cm-shard');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
      shardMethod: 'roundRobin',
    });
    cm.start();
    try {
      // Single instance should get all pairs
      const pairs = cm.getMyPairs(['BTC/USDT', 'ETH/USDT', 'SOL/USDT']);
      expect(pairs).toEqual(['BTC/USDT', 'ETH/USDT', 'SOL/USDT']);
    } finally {
      cm.stop();
    }
  });

  it('getMyPairs: returns subset when multiple peers exist', () => {
    const stateDir = path.join(tmpDir, 'cm-shard2');
    const cm1 = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
      shardMethod: 'roundRobin',
    });
    const cm2 = new ClusterManager({
      instanceId: 'cm-2',
      stateDir,
      syncIntervalMs: 60000,
      shardMethod: 'roundRobin',
    });
    cm1.start();
    cm2.start();
    try {
      const allPairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'DOGE/USDT'];
      const pairs1 = cm1.getMyPairs(allPairs);
      const pairs2 = cm2.getMyPairs(allPairs);
      // Together they should cover all pairs
      const combined = [...pairs1, ...pairs2].sort();
      expect(combined).toEqual([...allPairs].sort());
      // Neither should have all 4
      expect(pairs1.length).toBeLessThan(4);
      expect(pairs2.length).toBeLessThan(4);
    } finally {
      cm1.stop();
      cm2.stop();
    }
  });

  it('getInstanceId: returns configured instanceId', () => {
    const stateDir = path.join(tmpDir, 'cm-id');
    const cm = new ClusterManager({
      instanceId: 'my-instance-42',
      stateDir,
      syncIntervalMs: 60000,
    });
    expect(cm.getInstanceId()).toBe('my-instance-42');
  });

  it('isRunning: reflects start/stop state', () => {
    const stateDir = path.join(tmpDir, 'cm-running');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
    });
    expect(cm.isRunning()).toBe(false);
    cm.start();
    expect(cm.isRunning()).toBe(true);
    cm.stop();
    expect(cm.isRunning()).toBe(false);
  });

  it('start: is idempotent — calling twice does not error', () => {
    const stateDir = path.join(tmpDir, 'cm-idempotent');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
    });
    cm.start();
    cm.start(); // should be a no-op
    try {
      expect(cm.isRunning()).toBe(true);
    } finally {
      cm.stop();
    }
  });

  it('stop: is idempotent — calling twice does not error', () => {
    const stateDir = path.join(tmpDir, 'cm-stop2');
    const cm = new ClusterManager({
      instanceId: 'cm-1',
      stateDir,
      syncIntervalMs: 60000,
    });
    cm.start();
    cm.stop();
    cm.stop(); // should be a no-op
    expect(cm.isRunning()).toBe(false);
  });
});
