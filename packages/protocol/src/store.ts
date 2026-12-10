import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PushNotificationConfig, Task } from "./schemas.js";

export interface TaskStore {
  get(taskId: string): Promise<Task | undefined>;
  set(task: Task): Promise<void>;
  delete(taskId: string): Promise<boolean>;
  list(limit?: number): Promise<Task[]>;
  setPushConfig(taskId: string, config: PushNotificationConfig): Promise<void>;
  getPushConfig(taskId: string): Promise<PushNotificationConfig | undefined>;
}

export class InMemoryTaskStore implements TaskStore {
  private readonly tasks = new Map<string, Task>();
  private readonly pushConfigs = new Map<string, PushNotificationConfig>();

  public async get(taskId: string): Promise<Task | undefined> {
    const found = this.tasks.get(taskId);
    return found ? structuredClone(found) : undefined;
  }

  public async set(task: Task): Promise<void> {
    this.tasks.set(task.id, structuredClone(task));
  }

  public async delete(taskId: string): Promise<boolean> {
    this.pushConfigs.delete(taskId);
    return this.tasks.delete(taskId);
  }

  public async list(limit = 50): Promise<Task[]> {
    const all = Array.from(this.tasks.values()).reverse();
    return all.slice(0, limit).map((task) => structuredClone(task));
  }

  public async setPushConfig(taskId: string, config: PushNotificationConfig): Promise<void> {
    this.pushConfigs.set(taskId, structuredClone(config));
  }

  public async getPushConfig(taskId: string): Promise<PushNotificationConfig | undefined> {
    const found = this.pushConfigs.get(taskId);
    return found ? structuredClone(found) : undefined;
  }
}

interface PersistedFileShape {
  tasks: Record<string, Task>;
  pushConfigs: Record<string, PushNotificationConfig>;
}

/**
 * Atomic JSON file-backed task store for standalone `a2amesh serve` instances.
 */
export class FileTaskStore implements TaskStore {
  private readonly filePath: string;
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();
  private state: PersistedFileShape = { tasks: {}, pushConfigs: {} };

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      return;
    }
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedFileShape>;
      this.state = {
        tasks: parsed.tasks ?? {},
        pushConfigs: parsed.pushConfigs ?? {},
      };
    } catch {
      this.state = { tasks: {}, pushConfigs: {} };
    }
    this.loaded = true;
  }

  private async flush(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writeChain = this.writeChain.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      await writeFile(tmpPath, snapshot, "utf8");
      await rename(tmpPath, this.filePath);
    });
    await this.writeChain;
  }

  public async get(taskId: string): Promise<Task | undefined> {
    await this.ensureLoaded();
    const task = this.state.tasks[taskId];
    return task ? structuredClone(task) : undefined;
  }

  public async set(task: Task): Promise<void> {
    await this.ensureLoaded();
    this.state.tasks[task.id] = structuredClone(task);
    await this.flush();
  }

  public async delete(taskId: string): Promise<boolean> {
    await this.ensureLoaded();
    const existed = taskId in this.state.tasks;
    delete this.state.tasks[taskId];
    delete this.state.pushConfigs[taskId];
    if (existed) {
      await this.flush();
    }
    return existed;
  }

  public async list(limit = 50): Promise<Task[]> {
    await this.ensureLoaded();
    return Object.values(this.state.tasks)
      .reverse()
      .slice(0, limit)
      .map((task) => structuredClone(task));
  }

  public async setPushConfig(taskId: string, config: PushNotificationConfig): Promise<void> {
    await this.ensureLoaded();
    this.state.pushConfigs[taskId] = structuredClone(config);
    await this.flush();
  }

  public async getPushConfig(taskId: string): Promise<PushNotificationConfig | undefined> {
    await this.ensureLoaded();
    const config = this.state.pushConfigs[taskId];
    return config ? structuredClone(config) : undefined;
  }
}
