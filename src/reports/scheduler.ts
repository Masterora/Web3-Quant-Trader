export interface ScheduledTask {
  id: string;
  name: string;
  intervalMs: number;
  handler: () => Promise<void>;
  lastRunAt: number;
  nextRunAt: number;
  enabled: boolean;
}

export class ReportScheduler {
  private tasks: Map<string, ScheduledTask> = new Map();
  private timers: Map<string, NodeJS.Timeout> = new Map();
  private running: boolean = false;

  scheduleDaily(name: string, handler: () => Promise<void>): string {
    return this.schedule(name, 24 * 60 * 60 * 1000, handler);
  }

  scheduleWeekly(name: string, handler: () => Promise<void>): string {
    return this.schedule(name, 7 * 24 * 60 * 60 * 1000, handler);
  }

  scheduleMonthly(name: string, handler: () => Promise<void>): string {
    // Approximate: 30 days
    return this.schedule(name, 30 * 24 * 60 * 60 * 1000, handler);
  }

  schedule(name: string, intervalMs: number, handler: () => Promise<void>): string {
    const id = `${name}_${Date.now()}`;
    const task: ScheduledTask = {
      id,
      name,
      intervalMs,
      handler,
      lastRunAt: 0,
      nextRunAt: Date.now() + intervalMs,
      enabled: true,
    };
    this.tasks.set(id, task);

    if (this.running) {
      this.startTask(task);
    }

    return id;
  }

  private startTask(task: ScheduledTask): void {
    const timer = setInterval(async () => {
      if (!task.enabled) return;
      try {
        task.lastRunAt = Date.now();
        await task.handler();
        task.nextRunAt = Date.now() + task.intervalMs;
      } catch {
        // Silently ignore errors in scheduled tasks
      }
    }, task.intervalMs);
    this.timers.set(task.id, timer);
  }

  start(): void {
    this.running = true;
    for (const task of this.tasks.values()) {
      if (task.enabled && !this.timers.has(task.id)) {
        this.startTask(task);
      }
    }
  }

  stop(): void {
    this.running = false;
    for (const [, timer] of this.timers) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  getTask(id: string): ScheduledTask | undefined {
    return this.tasks.get(id);
  }

  getAllTasks(): ScheduledTask[] {
    return Array.from(this.tasks.values());
  }

  removeTask(id: string): boolean {
    const timer = this.timers.get(id);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(id);
    }
    return this.tasks.delete(id);
  }

  enableTask(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task) return false;
    task.enabled = true;
    return true;
  }

  disableTask(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task) return false;
    task.enabled = false;
    return true;
  }

  isRunning(): boolean {
    return this.running;
  }
}
