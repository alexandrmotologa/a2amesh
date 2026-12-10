import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import type { AgentSkill, Artifact, Message } from "@a2amesh/protocol";
import type { McpCallResult, McpToolDefinition, McpTransport } from "./types.js";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Real MCP client over stdio child process using newline-delimited JSON-RPC 2.0.
 */
export class StdioMcpTransport implements McpTransport {
  public readonly id: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private initialized = false;

  constructor(
    id: string,
    private readonly command: string,
    private readonly args: string[] = [],
    private readonly env?: Record<string, string>,
    private readonly timeoutMs = 10_000
  ) {
    this.id = id;
  }

  private ensureProcess(): void {
    if (this.proc) {
      return;
    }

    const child = spawn(this.command, this.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...this.env },
    });

    const rl = createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as {
          id?: number;
          result?: unknown;
          error?: { code: number; message: string };
        };
        if (typeof msg.id === "number" && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } catch {
        // Ignore non-JSON stderr/log lines if emitted
      }
    });

    child.on("exit", (code) => {
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`MCP process '${this.id}' exited with code ${code ?? -1}`));
        this.pending.delete(id);
      }
      this.proc = null;
      this.initialized = false;
    });

    this.proc = child;
  }

  private request(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.ensureProcess();
    const id = this.nextId++;
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params ? { params } : {}),
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request '${method}' timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.proc!.stdin.write(`${payload}\n`);
    });
  }

  private notify(method: string, params?: Record<string, unknown>): void {
    this.ensureProcess();
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      method,
      ...(params ? { params } : {}),
    });
    this.proc!.stdin.write(`${payload}\n`);
  }

  public async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "a2amesh-bridge", version: "0.1.0" },
    });
    this.notify("notifications/initialized");
    this.initialized = true;
  }

  public async listTools(): Promise<McpToolDefinition[]> {
    await this.initialize();
    const res = (await this.request("tools/list")) as { tools?: McpToolDefinition[] };
    return res.tools ?? [];
  }

  public async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    await this.initialize();
    const res = (await this.request("tools/call", {
      name,
      arguments: args,
    })) as McpCallResult;
    return res;
  }

  public async close(): Promise<void> {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
      this.initialized = false;
    }
  }
}

/**
 * Streamable HTTP MCP client transport.
 */
export class HttpMcpTransport implements McpTransport {
  public readonly id: string;
  private initialized = false;
  private nextId = 1;

  constructor(
    id: string,
    private readonly url: string,
    private readonly headers: Record<string, string> = {},
    private readonly timeoutMs = 10_000
  ) {
    this.id = id;
  }

  private async rpc(
    method: string,
    params?: Record<string, unknown>,
    traceParent?: string
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...this.headers,
          ...(traceParent ? { traceparent: traceParent } : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: this.nextId++,
          method,
          ...(params ? { params } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP MCP endpoint returned ${response.status}`);
      }

      const json = (await response.json()) as {
        result?: unknown;
        error?: { code: number; message: string };
      };
      if (json.error) {
        throw new Error(`MCP error ${json.error.code}: ${json.error.message}`);
      }
      return json.result;
    } finally {
      clearTimeout(timer);
    }
  }

  public async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "a2amesh-bridge", version: "0.1.0" },
    });
    this.initialized = true;
  }

  public async listTools(): Promise<McpToolDefinition[]> {
    await this.initialize();
    const res = (await this.rpc("tools/list")) as { tools?: McpToolDefinition[] };
    return res.tools ?? [];
  }

  public async callTool(
    name: string,
    args: Record<string, unknown>,
    traceParent?: string
  ): Promise<McpCallResult> {
    await this.initialize();
    return (await this.rpc("tools/call", { name, arguments: args }, traceParent)) as McpCallResult;
  }
}

/**
 * In-process MCP transport for serverless runtimes (Vercel Functions) and unit tests.
 */
export class InProcessMcpTransport implements McpTransport {
  public readonly id: string;

  constructor(
    id: string,
    private readonly tools: McpToolDefinition[],
    private readonly executor: (name: string, args: Record<string, unknown>) => Promise<McpCallResult> | McpCallResult
  ) {
    this.id = id;
  }

  public async initialize(): Promise<void> {}

  public async listTools(): Promise<McpToolDefinition[]> {
    return this.tools;
  }

  public async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    return await this.executor(name, args);
  }
}

/**
 * Exposes MCP tools as A2A skills and translates A2A Messages into MCP tools/call invocations.
 */
export class McpA2ABridge {
  private cachedTools: McpToolDefinition[] | null = null;

  constructor(
    public readonly transport: McpTransport,
    private readonly requiredScopes: string[] = []
  ) {}

  public async discoverSkills(refresh = false): Promise<AgentSkill[]> {
    if (!this.cachedTools || refresh) {
      this.cachedTools = await this.transport.listTools();
    }

    return this.cachedTools.map((tool) => ({
      id: `mcp:${this.transport.id}:${tool.name}`,
      name: `${this.transport.id} / ${tool.name}`,
      description: tool.description ?? `MCP tool ${tool.name} on ${this.transport.id}`,
      tags: ["mcp", this.transport.id, ...tool.name.split("_")],
      inputModes: ["application/json", "text/plain"],
      outputModes: ["application/json", "text/plain"],
      ...(this.requiredScopes.length > 0 ? { requiredScopes: this.requiredScopes } : {}),
    }));
  }

  public extractToolArguments(message: Message): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    for (const part of message.parts) {
      if (part.type === "data") {
        Object.assign(merged, part.data);
      } else if (part.type === "text") {
        const trimmed = part.text.trim();
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
          try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            Object.assign(merged, parsed);
            continue;
          } catch {
            // Fall back to text extraction
          }
        }
        const vatMatch = trimmed.match(/\b([A-Z]{2}[A-Z0-9]{4,12})\b/);
        if (vatMatch && !merged.vatId) {
          merged.vatId = vatMatch[1];
        }
        if (!merged.query) {
          merged.query = trimmed;
        }
        if (!merged.vendorName) {
          const vendorMatch = trimmed.match(/vendor\s+([A-Za-z0-9 &.,-]{3,40})/i);
          if (vendorMatch) {
            merged.vendorName = vendorMatch[1].trim();
          }
        }
      }
    }
    return merged;
  }

  public async invokeSkill(
    skillId: string,
    message: Message,
    traceParent?: string
  ): Promise<{ artifact: Artifact; summaryText: string; isError: boolean }> {
    const prefix = `mcp:${this.transport.id}:`;
    if (!skillId.startsWith(prefix)) {
      throw new Error(`Skill '${skillId}' does not belong to MCP bridge '${this.transport.id}'`);
    }

    const toolName = skillId.slice(prefix.length);
    const args = this.extractToolArguments(message);
    const result = await this.transport.callTool(toolName, args, traceParent);

    const parsedPayloads: Record<string, unknown>[] = [];
    const textChunks: string[] = [];

    for (const item of result.content) {
      if (item.type === "text" && item.text) {
        textChunks.push(item.text);
        try {
          const maybeObj = JSON.parse(item.text) as unknown;
          if (maybeObj && typeof maybeObj === "object" && !Array.isArray(maybeObj)) {
            parsedPayloads.push(maybeObj as Record<string, unknown>);
          }
        } catch {
          // Keep plain text chunk
        }
      } else if (item.data && typeof item.data === "object") {
        parsedPayloads.push(item.data as Record<string, unknown>);
      }
    }

    const parts: Artifact["parts"] = [];
    if (parsedPayloads.length > 0) {
      parts.push({
        type: "data",
        data:
          parsedPayloads.length === 1
            ? parsedPayloads[0]
            : { results: parsedPayloads },
      });
    }
    if (textChunks.length > 0 && parsedPayloads.length === 0) {
      parts.push({ type: "text", text: textChunks.join("\n") });
    }
    if (parts.length === 0) {
      parts.push({ type: "data", data: { ok: !result.isError } });
    }

    return {
      artifact: {
        name: `mcp-${toolName}-output`,
        description: `Result from MCP tool '${toolName}' via bridge '${this.transport.id}'`,
        parts,
        lastChunk: true,
        metadata: {
          mcpServer: this.transport.id,
          mcpTool: toolName,
        },
      },
      summaryText: textChunks.join("\n") || `Executed MCP tool '${toolName}'.`,
      isError: Boolean(result.isError),
    };
  }
}
