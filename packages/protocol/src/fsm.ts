import {
  A2A_ERROR_CODES,
  type Artifact,
  type Message,
  type Task,
  type TaskState,
  type TaskStatus,
} from "./schemas.js";

export const TERMINAL_TASK_STATES: ReadonlySet<TaskState> = new Set([
  "completed",
  "failed",
  "canceled",
]);

export const ALLOWED_TRANSITIONS: Readonly<Record<TaskState, readonly TaskState[]>> = {
  submitted: ["working", "canceled", "failed"],
  working: ["input-required", "completed", "failed", "canceled"],
  "input-required": ["working", "completed", "failed", "canceled"],
  completed: [],
  failed: [],
  canceled: [],
};

export class A2AProtocolError extends Error {
  public readonly code: number;
  public readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "A2AProtocolError";
    this.code = code;
    this.data = data;
  }
}

export function isTerminalState(state: TaskState): boolean {
  return TERMINAL_TASK_STATES.has(state);
}

export function canTransition(from: TaskState, to: TaskState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidTransition(from: TaskState, to: TaskState): void {
  if (!canTransition(from, to)) {
    throw new A2AProtocolError(
      A2A_ERROR_CODES.INVALID_STATE_TRANSITION,
      `Invalid A2A task state transition from '${from}' to '${to}'`,
      { from, to, allowed: ALLOWED_TRANSITIONS[from] }
    );
  }
}

export class TaskStateMachine {
  /**
   * Create a new Task initialized in the canonical `submitted` state.
   */
  public static createTask(options: {
    id: string;
    sessionId?: string;
    initialMessage: Message;
    metadata?: Record<string, unknown>;
    now?: Date;
  }): Task {
    const timestamp = (options.now ?? new Date()).toISOString();
    const status: TaskStatus = {
      state: "submitted",
      timestamp,
    };

    return {
      id: options.id,
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      status,
      statusHistory: [status],
      artifacts: [],
      history: [options.initialMessage],
      ...(options.metadata ? { metadata: { ...options.metadata } } : {}),
    };
  }

  /**
   * Transition an existing task to a new state, validating against the transition matrix.
   */
  public static transition(
    task: Task,
    nextState: TaskState,
    options?: {
      message?: Message;
      metadataPatch?: Record<string, unknown>;
      now?: Date;
    }
  ): Task {
    assertValidTransition(task.status.state, nextState);

    const timestamp = (options?.now ?? new Date()).toISOString();
    const nextStatus: TaskStatus = {
      state: nextState,
      ...(options?.message ? { message: options.message } : {}),
      timestamp,
    };

    const nextHistory = [...(task.history ?? [])];
    if (options?.message) {
      nextHistory.push(options.message);
    }

    const nextStatusHistory = [...(task.statusHistory ?? [task.status]), nextStatus];

    const nextMetadata = options?.metadataPatch
      ? { ...(task.metadata ?? {}), ...options.metadataPatch }
      : task.metadata;

    return {
      ...task,
      status: nextStatus,
      statusHistory: nextStatusHistory,
      history: nextHistory,
      ...(nextMetadata ? { metadata: nextMetadata } : {}),
    };
  }

  /**
   * Append or merge a typed Artifact onto a task.
   */
  public static appendArtifact(task: Task, artifact: Artifact): Task {
    const existing = [...(task.artifacts ?? [])];
    if (artifact.append && artifact.index !== undefined && existing[artifact.index]) {
      const target = existing[artifact.index];
      existing[artifact.index] = {
        ...target,
        ...artifact,
        parts: [...target.parts, ...artifact.parts],
      };
    } else {
      const index = artifact.index ?? existing.length;
      existing.push({ ...artifact, index });
    }

    return {
      ...task,
      artifacts: existing,
    };
  }

  /**
   * Append a user or agent message to the task conversation history without changing state.
   */
  public static appendMessage(task: Task, message: Message): Task {
    return {
      ...task,
      history: [...(task.history ?? []), message],
    };
  }
}
