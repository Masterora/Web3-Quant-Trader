export interface ShardAssignment {
  instanceId: string;
  pairs: string[];
}

export class StrategySharder {
  // Simple hash function
  private hash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit int
    }
    return Math.abs(hash);
  }

  assignPairs(allPairs: string[], instances: string[], method: 'hash' | 'roundRobin' = 'hash'): ShardAssignment[] {
    if (instances.length === 0) return [];
    if (allPairs.length === 0) return instances.map(id => ({ instanceId: id, pairs: [] }));

    const assignments = new Map<string, string[]>();
    for (const id of instances) {
      assignments.set(id, []);
    }

    if (method === 'hash') {
      for (const pair of allPairs) {
        const idx = this.hash(pair) % instances.length;
        assignments.get(instances[idx])!.push(pair);
      }
    } else {
      // Round-robin
      for (let i = 0; i < allPairs.length; i++) {
        const idx = i % instances.length;
        assignments.get(instances[idx])!.push(allPairs[i]);
      }
    }

    return Array.from(assignments.entries()).map(([instanceId, pairs]) => ({ instanceId, pairs }));
  }

  getMyPairs(allPairs: string[], allInstances: string[], myInstanceId: string, method: 'hash' | 'roundRobin' = 'hash'): string[] {
    const assignments = this.assignPairs(allPairs, allInstances, method);
    return assignments.find(a => a.instanceId === myInstanceId)?.pairs ?? [];
  }
}
