import { randomBytes } from "node:crypto";
import {
  hasRequiredScopes,
  issueContinuationToken,
  redactObject,
  signAgentCard,
  signWebhookPayload,
  verifyAgentCardSignature,
  verifyCapabilityToken,
  verifyContinuationToken,
} from "@a2amesh/auth";
import {
  A2A_ERROR_CODES,
  A2AProtocolError,
  AgentCardSchema,
  InMemoryTaskStore,
  JsonRpcRequestSchema,
  SkillRouter,
  TaskCancelParamsSchema,
  TaskGetParamsSchema,
  TaskPushNotificationConfigSchema,
  TaskSendParamsSchema,
  TaskStateMachine,
  isTerminalState,
  makeJsonRpcError,
  makeJsonRpcSuccess,
  type AgentCard,
  type AgentSkill,
  type JsonRpcResponse,
  type Message,
  type Task,
  type TaskArtifactUpdateEvent,
  type TaskStatusUpdateEvent,
  type TaskStore,
} from "@a2amesh/protocol";
import { PeerCircuitBreaker } from "./circuit-breaker.js";
import { COMPLIANCE_MCP_TOOLS, executeComplianceMcpTool } from "./compliance-tools.js";
import {
  HttpMcpTransport,
  InProcessMcpTransport,
  McpA2ABridge,
  StdioMcpTransport,
} from "./mcp-adapter.js";
import { N8nA2ABridge } from "./n8n-adapter.js";
import type { FederationConfig, RemoteA2APeerConfig, TraceHop, TraceRecord } from "./types.js";

export type StreamEvent =
  | { type: "status"; event: TaskStatusUpdateEvent }
  | { type: "artifact"; event: TaskArtifactUpdateEvent };

export interface GatewayMetrics {
  requestsTotal: number;
  tasksCreated: number;
  tasksCompleted: number;
  tasksInputRequired: number;
  tasksFailed: number;
  tasksCanceled: number;
  invalidTransitionsBlocked: number;
}

function generateTraceParent(): { traceId: string; traceparent: string } {
  const traceId = randomBytes(16).toString("hex");
  const spanId = randomBytes(8).toString("hex");
  return {
    traceId,
    traceparent: `00-${traceId}-${spanId}-01`,
  };
}

function extractTextSummary(message: Message): string {
  return message.parts
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "data") return JSON.stringify(part.data);
      return part.file.name ?? part.file.uri ?? "file";
    })
    .join(" ");
}

function extractExplicitSkillId(message: Message, metadata?: Record<string, unknown>): string | undefined {
  if (metadata && typeof metadata.skillId === "string") {
    return metadata.skillId;
  }
  for (const part of message.parts) {
    if (part.type === "data" && typeof part.data.skillId === "string") {
      return part.data.skillId;
    }
  }
  return undefined;
}

/**
 * Central A2A Federation Hub uniting MCP bridges, n8n workflows, and remote A2A peers.
 */
export class FederationHub {
  public readonly config: FederationConfig;
  public readonly store: TaskStore;
  private readonly router = new SkillRouter();
  private readonly mcpBridges: McpA2ABridge[] = [];
  private readonly n8nBridge: N8nA2ABridge;
  private readonly peerBreakers = new Map<string, PeerCircuitBreaker>();
  private readonly peerSkillIndex = new Map<string, RemoteA2APeerConfig>();
  private readonly traces: TraceRecord[] = [];
  private readonly metrics: GatewayMetrics = {
    requestsTotal: 0,
    tasksCreated: 0,
    tasksCompleted: 0,
    tasksInputRequired: 0,
    tasksFailed: 0,
    tasksCanceled: 0,
    invalidTransitionsBlocked: 0,
  };
  private cachedPeerSkills: AgentSkill[] = [];
  private lastDiscoveryAt = 0;

  constructor(config: FederationConfig, store?: TaskStore) {
    this.config = config;
    this.store = store ?? new InMemoryTaskStore();
    this.n8nBridge = new N8nA2ABridge(config.n8nWorkflows ?? []);

    for (const mcpCfg of config.mcpServers ?? []) {
      if (mcpCfg.transport === "stdio" && mcpCfg.command) {
        const transport = new StdioMcpTransport(
          mcpCfg.id,
          mcpCfg.command,
          mcpCfg.args ?? [],
          mcpCfg.env
        );
        this.mcpBridges.push(new McpA2ABridge(transport, mcpCfg.requiredScopes));
      } else if (mcpCfg.transport === "http" && mcpCfg.url) {
        const transport = new HttpMcpTransport(mcpCfg.id, mcpCfg.url, mcpCfg.headers);
        this.mcpBridges.push(new McpA2ABridge(transport, mcpCfg.requiredScopes));
      } else if (mcpCfg.transport === "in-process") {
        const transport = new InProcessMcpTransport(
          mcpCfg.id,
          COMPLIANCE_MCP_TOOLS,
          executeComplianceMcpTool
        );
        this.mcpBridges.push(new McpA2ABridge(transport, mcpCfg.requiredScopes));
      }
    }

    for (const peer of config.remotePeers ?? []) {
      this.peerBreakers.set(peer.id, new PeerCircuitBreaker());
    }
  }

  private getSigningSecret(): string {
    return this.config.signing?.secret ?? "a2amesh-dev-ephemeral-secret";
  }

  public async discoverAllSkills(forceRefresh = false): Promise<AgentSkill[]> {
    const skills: AgentSkill[] = [];

    for (const bridge of this.mcpBridges) {
      try {
        const mcpSkills = await bridge.discoverSkills(forceRefresh);
        skills.push(...mcpSkills);
      } catch {
        // Keep available skills if one MCP server is temporarily unreachable
      }
    }

    skills.push(...this.n8nBridge.listSkills());
    if (this.config.extraSkills) {
      skills.push(...this.config.extraSkills);
    }

    const now = Date.now();
    if (forceRefresh || now - this.lastDiscoveryAt > 30_000) {
      this.cachedPeerSkills = await this.refreshRemotePeerSkills();
      this.lastDiscoveryAt = now;
    }
    skills.push(...this.cachedPeerSkills);

    if (this.mcpBridges.length > 0 && this.n8nBridge.listSkills().length > 0) {
      const hasComposite = skills.some((s) => s.id === "orchestrator:onboard-and-audit");
      if (!hasComposite) {
        skills.push({
          id: "orchestrator:onboard-and-audit",
          name: "Composite Vendor Audit & Onboarding Pipeline",
          description:
            "Multi-protocol pipeline chaining MCP sanctions screening, MCP contract clause audit, n8n HITL approval gate, and MCP VAT verification.",
          tags: ["orchestrator", "pipeline", "mcp", "n8n", "vendor", "audit", "vat", "hitl"],
          inputModes: ["application/json", "text/plain"],
          outputModes: ["application/json", "text/plain"],
          requiredScopes: ["compliance:read", "vendor:write"],
        });
      }
    }

    if (skills.length === 0) {
      skills.push({
        id: "orchestrator:route",
        name: "Federation Orchestrator",
        description: "Default A2A orchestrator skill routing incoming requests across federation peers.",
        tags: ["a2a", "orchestrator"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["text/plain", "application/json"],
      });
    }

    return skills;
  }

  private async refreshRemotePeerSkills(): Promise<AgentSkill[]> {
    const discovered: AgentSkill[] = [];
    this.peerSkillIndex.clear();

    for (const peer of this.config.remotePeers ?? []) {
      const breaker = this.peerBreakers.get(peer.id)!;
      if (!breaker.canExecute()) continue;

      try {
        const base = peer.url.replace(/\/$/, "");
        const res = await fetch(`${base}/.well-known/agent.json`, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(peer.timeoutMs ?? 5000),
        });
        if (!res.ok) {
          breaker.recordFailure();
          continue;
        }
        const raw = await res.json();
        const card = AgentCardSchema.parse(raw);

        if (peer.jwsPublicKeyPem || peer.jwsSecret) {
          const check = verifyAgentCardSignature(card, {
            publicKeyPem: peer.jwsPublicKeyPem,
            secret: peer.jwsSecret,
            compactJws: res.headers.get("x-a2a-signature") ?? undefined,
          });
          if (!check.valid) {
            breaker.recordFailure();
            continue;
          }
        }

        breaker.recordSuccess();
        for (const skill of card.skills) {
          const federatedId = `peer:${peer.id}:${skill.id}`;
          this.peerSkillIndex.set(federatedId, peer);
          discovered.push({
            ...skill,
            id: federatedId,
            tags: [...skill.tags, "remote-peer", peer.id],
            requiredScopes: peer.requiredScopes ?? skill.requiredScopes,
          });
        }
      } catch {
        breaker.recordFailure();
      }
    }

    return discovered;
  }

  public async buildSignedAgentCard(baseUrlOverride?: string): Promise<{
    card: AgentCard;
    compactJws?: string;
  }> {
    const skills = await this.discoverAllSkills();
    const baseCard: AgentCard = {
      name: this.config.agentName,
      description: this.config.agentDescription,
      url: `${(baseUrlOverride ?? this.config.baseUrl).replace(/\/$/, "")}/api/a2a`,
      version: this.config.version,
      ...(this.config.provider ? { provider: this.config.provider } : {}),
      capabilities: {
        streaming: true,
        pushNotifications: true,
        stateTransitionHistory: true,
      },
      authentication: this.config.requireCapabilityToken
        ? { schemes: ["Bearer"] }
        : undefined,
      defaultInputModes: ["text/plain", "application/json"],
      defaultOutputModes: ["text/plain", "application/json"],
      skills,
    };

    const signing = this.config.signing;
    if (!signing) {
      return { card: baseCard };
    }

    return signAgentCard(baseCard, {
      alg: signing.alg,
      secret: signing.secret ?? this.getSigningSecret(),
      privateKeyPem: signing.privateKeyPem,
      keyId: signing.keyId,
    });
  }

  public getTraces(limit = 30): TraceRecord[] {
    return this.traces.slice(-limit).reverse();
  }

  public getMetrics(): GatewayMetrics {
    return { ...this.metrics };
  }

  private recordTrace(record: TraceRecord): void {
    this.traces.push({
      ...record,
      summary: redactObject(record.summary),
    });
    if (this.traces.length > 200) {
      this.traces.shift();
    }
  }

  private resolveCallerScopes(authHeader?: string): {
    scopes?: string[];
    authError?: string;
  } {
    if (!authHeader && !this.config.requireCapabilityToken) {
      return {};
    }
    const token = authHeader?.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return { scopes: [], authError: "Missing Bearer capability token" };
    }
    const check = verifyCapabilityToken(token, this.getSigningSecret());
    if (!check.valid || !check.claims) {
      return { scopes: [], authError: check.reason ?? "Invalid capability token" };
    }
    return { scopes: check.claims.scopes };
  }

  public async handleJsonRpc(
    rawBody: unknown,
    options?: { authorization?: string; traceparent?: string; callbackBaseUrl?: string }
  ): Promise<JsonRpcResponse> {
    this.metrics.requestsTotal += 1;

    const parsedReq = JsonRpcRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return makeJsonRpcError(
        null,
        A2A_ERROR_CODES.INVALID_REQUEST,
        "Invalid JSON-RPC 2.0 request envelope",
        parsedReq.error.flatten()
      );
    }

    const req = parsedReq.data;
    const rpcId = req.id ?? null;

    try {
      switch (req.method) {
        case "tasks/send": {
          const params = TaskSendParamsSchema.safeParse(req.params);
          if (!params.success) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.INVALID_PARAMS,
              "Invalid parameters for tasks/send",
              params.error.flatten()
            );
          }
          const task = await this.executeTask(params.data, options);
          return makeJsonRpcSuccess(rpcId, task);
        }

        case "tasks/get": {
          const params = TaskGetParamsSchema.safeParse(req.params);
          if (!params.success) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.INVALID_PARAMS,
              "Invalid parameters for tasks/get",
              params.error.flatten()
            );
          }
          const task = await this.store.get(params.data.id);
          if (!task) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.TASK_NOT_FOUND,
              `Task '${params.data.id}' not found`
            );
          }
          if (params.data.historyLength !== undefined && task.history) {
            task.history = task.history.slice(-params.data.historyLength);
          }
          return makeJsonRpcSuccess(rpcId, task);
        }

        case "tasks/cancel": {
          const params = TaskCancelParamsSchema.safeParse(req.params);
          if (!params.success) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.INVALID_PARAMS,
              "Invalid parameters for tasks/cancel",
              params.error.flatten()
            );
          }
          const task = await this.store.get(params.data.id);
          if (!task) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.TASK_NOT_FOUND,
              `Task '${params.data.id}' not found`
            );
          }
          if (isTerminalState(task.status.state)) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.TASK_NOT_CANCELABLE,
              `Task '${task.id}' is already in terminal state '${task.status.state}'`
            );
          }
          const canceled = TaskStateMachine.transition(task, "canceled", {
            message: {
              role: "agent",
              parts: [{ type: "text", text: "Task canceled by caller." }],
            },
          });
          this.metrics.tasksCanceled += 1;
          await this.store.set(canceled);
          return makeJsonRpcSuccess(rpcId, canceled);
        }

        case "tasks/pushNotification/set": {
          const params = TaskPushNotificationConfigSchema.safeParse(req.params);
          if (!params.success) {
            return makeJsonRpcError(
              rpcId,
              A2A_ERROR_CODES.INVALID_PARAMS,
              "Invalid parameters for tasks/pushNotification/set",
              params.error.flatten()
            );
          }
          await this.store.setPushConfig(params.data.id, params.data.pushNotificationConfig);
          return makeJsonRpcSuccess(rpcId, params.data);
        }

        default:
          return makeJsonRpcError(
            rpcId,
            A2A_ERROR_CODES.METHOD_NOT_FOUND,
            `Method '${req.method}' not found`
          );
      }
    } catch (error) {
      if (error instanceof A2AProtocolError) {
        if (error.code === A2A_ERROR_CODES.INVALID_STATE_TRANSITION) {
          this.metrics.invalidTransitionsBlocked += 1;
        }
        return makeJsonRpcError(rpcId, error.code, error.message, error.data);
      }
      return makeJsonRpcError(
        rpcId,
        A2A_ERROR_CODES.INTERNAL_ERROR,
        error instanceof Error ? error.message : "Internal gateway error"
      );
    }
  }

  public async *streamTask(
    rawParams: unknown,
    options?: { authorization?: string; traceparent?: string; callbackBaseUrl?: string }
  ): AsyncGenerator<StreamEvent> {
    const params = TaskSendParamsSchema.parse(rawParams);
    const events: StreamEvent[] = [];

    await this.executeTask(params, options, (event) => {
      events.push(event);
    });

    for (const event of events) {
      yield event;
    }
  }

  private async executeTask(
    params: ReturnType<typeof TaskSendParamsSchema.parse>,
    options?: { authorization?: string; traceparent?: string; callbackBaseUrl?: string },
    emit?: (event: StreamEvent) => void
  ): Promise<Task> {
    const started = Date.now();
    const trace = options?.traceparent
      ? { traceId: options.traceparent.split("-")[1] ?? randomBytes(16).toString("hex"), traceparent: options.traceparent }
      : generateTraceParent();

    if (params.pushNotification) {
      await this.store.setPushConfig(params.id, params.pushNotification);
    }

    let task = await this.store.get(params.id);
    let priorPendingData: Record<string, unknown> | undefined;
    let resumeSkillId: string | undefined;

    // Stateless continuation recovery for serverless runtimes (Vercel Functions)
    const rawResumeToken = params.metadata?.a2a_resume_token;
    if (!task && typeof rawResumeToken === "string") {
      const verified = verifyContinuationToken(rawResumeToken, this.getSigningSecret());
      if (verified.valid && verified.payload && verified.payload.taskId === params.id) {
        priorPendingData = verified.payload.pendingData;
        resumeSkillId = verified.payload.skillId;
        const pausedStatus = verified.payload.statusHistory[verified.payload.statusHistory.length - 1] ?? {
          state: "input-required" as const,
          timestamp: new Date().toISOString(),
        };
        task = {
          id: params.id,
          sessionId: params.sessionId ?? verified.payload.sessionId,
          status: pausedStatus,
          statusHistory: verified.payload.statusHistory,
          history: verified.payload.history,
          artifacts: [],
        };
      }
    }

    if (!task) {
      task = TaskStateMachine.createTask({
        id: params.id,
        sessionId: params.sessionId,
        initialMessage: params.message,
        metadata: {
          traceId: trace.traceId,
          ...(params.metadata ?? {}),
        },
      });
      this.metrics.tasksCreated += 1;
      emit?.({
        type: "status",
        event: { id: task.id, status: task.status, final: false },
      });
    } else {
      if (isTerminalState(task.status.state)) {
        throw new A2AProtocolError(
          A2A_ERROR_CODES.INVALID_STATE_TRANSITION,
          `Task '${task.id}' is already terminal (${task.status.state}) and cannot accept new messages`
        );
      }
      if (task.status.state === "input-required" && task.metadata?.pendingData) {
        priorPendingData = task.metadata.pendingData as Record<string, unknown>;
      }
      if (task.status.state === "input-required" && typeof task.metadata?.activeSkillId === "string") {
        resumeSkillId = task.metadata.activeSkillId;
      }
      task = TaskStateMachine.appendMessage(task, params.message);
    }

    task = TaskStateMachine.transition(task, "working", {
      message: {
        role: "agent",
        parts: [{ type: "text", text: "Routing task across federation bridges." }],
      },
    });
    await this.store.set(task);
    emit?.({
      type: "status",
      event: { id: task.id, status: task.status, final: false },
    });

    const skills = await this.discoverAllSkills();
    const { scopes: callerScopes, authError } = this.resolveCallerScopes(options?.authorization);
    const explicitSkillId = resumeSkillId ?? extractExplicitSkillId(params.message, params.metadata);

    if (authError) {
      task = TaskStateMachine.transition(task, "failed", {
        message: {
          role: "agent",
          parts: [{ type: "text", text: `Authorization rejected: ${authError}` }],
        },
        metadataPatch: { authError },
      });
      this.metrics.tasksFailed += 1;
      await this.store.set(task);
      emit?.({ type: "status", event: { id: task.id, status: task.status, final: true } });
      this.recordTrace({
        traceId: trace.traceId,
        traceparent: trace.traceparent,
        taskId: task.id,
        skillId: explicitSkillId ?? "auth-guard",
        targetType: "orchestrator",
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        state: task.status.state,
        summary: { authError, input: extractMessagePreview(params.message) },
      });
      return task;
    }

    let selectedSkill: AgentSkill | undefined;
    let routeBreakdown: Record<string, unknown> | undefined;

    if (explicitSkillId) {
      selectedSkill = skills.find((s) => s.id === explicitSkillId);
    }

    if (!selectedSkill) {
      const query = extractTextSummary(params.message);
      const ranked = this.router.rank(query, skills, callerScopes);
      if (ranked[0]) {
        selectedSkill = ranked[0].skill;
        routeBreakdown = {
          selectedSkillId: ranked[0].skill.id,
          score: ranked[0].score,
          bm25: ranked[0].bm25,
          tagOverlap: ranked[0].tagOverlap,
          scopePenalty: ranked[0].scopePenalty,
          topCandidates: ranked.slice(0, 4).map((r) => ({
            skillId: r.skill.id,
            score: r.score,
            bm25: r.bm25,
            tagOverlap: r.tagOverlap,
            scopePenalty: r.scopePenalty,
          })),
        };
      }
    }

    if (!selectedSkill) {
      task = TaskStateMachine.transition(task, "failed", {
        message: { role: "agent", parts: [{ type: "text", text: "No matching skill registered." }] },
      });
      this.metrics.tasksFailed += 1;
      await this.store.set(task);
      emit?.({ type: "status", event: { id: task.id, status: task.status, final: true } });
      return task;
    }

    // Scope enforcement when caller authentication is active
    if (callerScopes !== undefined && selectedSkill.requiredScopes?.length) {
      if (!hasRequiredScopes(callerScopes, selectedSkill.requiredScopes)) {
        task = TaskStateMachine.transition(task, "failed", {
          message: {
            role: "agent",
            parts: [
              {
                type: "text",
                text: `Missing required scope(s) for skill '${selectedSkill.id}': ${selectedSkill.requiredScopes.join(", ")}`,
              },
            ],
          },
        });
        this.metrics.tasksFailed += 1;
        await this.store.set(task);
        emit?.({ type: "status", event: { id: task.id, status: task.status, final: true } });
        return task;
      }
    }

    // Dispatch to matching adapter
    let targetType: TraceRecord["targetType"] = "orchestrator";
    const hops: TraceHop[] = Array.isArray(priorPendingData?.__priorHops)
      ? [...(priorPendingData.__priorHops as TraceHop[])]
      : [];

    if (selectedSkill.id === "orchestrator:onboard-and-audit") {
      targetType = "orchestrator";
      const mcpBridge = this.mcpBridges[0];
      const n8nSkill = this.n8nBridge.listSkills()[0];

      if (!mcpBridge || !n8nSkill) {
        task = TaskStateMachine.transition(task, "failed", {
          message: {
            role: "agent",
            parts: [{ type: "text", text: "Composite pipeline requires both MCP and n8n bridges." }],
          },
        });
        this.metrics.tasksFailed += 1;
      } else {
        const isResuming = Boolean(priorPendingData);
        const stepOutputs: Record<string, unknown> =
          (priorPendingData?.__stepOutputs as Record<string, unknown> | undefined) ?? {};

        if (!isResuming) {
          // Hop 1: MCP Sanctions Check
          const h1Start = Date.now();
          const sanctionsRes = await mcpBridge.invokeSkill(
            `mcp:${mcpBridge.transport.id}:check_vendor_sanctions`,
            params.message,
            trace.traceparent
          );
          hops.push({
            target: "mcp",
            skillId: `mcp:${mcpBridge.transport.id}:check_vendor_sanctions`,
            durationMs: Math.max(1, Date.now() - h1Start),
            status: sanctionsRes.isError ? "failed" : "completed",
          });
          stepOutputs.sanctions = sanctionsRes.artifact.parts[0];
          emit?.({ type: "artifact", event: { id: task.id, artifact: sanctionsRes.artifact } });
          task = TaskStateMachine.appendArtifact(task, sanctionsRes.artifact);

          // Hop 2: MCP Contract Clause Audit
          const h2Start = Date.now();
          const clausesRes = await mcpBridge.invokeSkill(
            `mcp:${mcpBridge.transport.id}:audit_contract_clauses`,
            params.message,
            trace.traceparent
          );
          hops.push({
            target: "mcp",
            skillId: `mcp:${mcpBridge.transport.id}:audit_contract_clauses`,
            durationMs: Math.max(1, Date.now() - h2Start),
            status: clausesRes.isError ? "failed" : "completed",
          });
          stepOutputs.clauses = clausesRes.artifact.parts[0];
          emit?.({ type: "artifact", event: { id: task.id, artifact: clausesRes.artifact } });
          task = TaskStateMachine.appendArtifact(task, clausesRes.artifact);
        }

        // Hop 3: n8n Vendor Onboarding HITL Gate
        const h3Start = Date.now();
        const n8nResult = await this.n8nBridge.execute({
          skillId: n8nSkill.id,
          taskId: task.id,
          sessionId: task.sessionId,
          message: params.message,
          priorPendingData,
          callbackUrl: options?.callbackBaseUrl
            ? `${options.callbackBaseUrl.replace(/\/$/, "")}/webhooks/n8n/${task.id}`
            : undefined,
          traceParent: trace.traceparent,
        });
        hops.push({
          target: "n8n",
          skillId: n8nSkill.id,
          durationMs: Math.max(1, Date.now() - h3Start),
          status: n8nResult.outcome,
        });

        if (n8nResult.outcome === "input-required") {
          const pendingWithPipeline = {
            ...(n8nResult.pendingData ?? {}),
            __priorHops: hops,
            __stepOutputs: stepOutputs,
          };
          const continuationToken = issueContinuationToken(
            {
              taskId: task.id,
              sessionId: task.sessionId,
              skillId: selectedSkill.id,
              pendingData: pendingWithPipeline,
              statusHistory: task.statusHistory ?? [task.status],
              history: task.history ?? [],
            },
            this.getSigningSecret()
          );

          task = TaskStateMachine.transition(task, "input-required", {
            message: {
              role: "agent",
              parts: [
                { type: "text", text: n8nResult.prompt ?? "Additional input required." },
                {
                  type: "data",
                  data: {
                    requiredFields: n8nResult.requiredFields ?? [],
                    pendingData: n8nResult.pendingData ?? {},
                  },
                },
              ],
            },
            metadataPatch: {
              activeSkillId: selectedSkill.id,
              pendingData: pendingWithPipeline,
              requiredFields: n8nResult.requiredFields ?? [],
              a2a_resume_token: continuationToken,
              hops,
              route: routeBreakdown,
            },
          });
          this.metrics.tasksInputRequired += 1;
        } else if (n8nResult.outcome === "completed") {
          // Hop 4: Final MCP VAT Verification after n8n approval
          const h4Start = Date.now();
          const vatRes = await mcpBridge.invokeSkill(
            `mcp:${mcpBridge.transport.id}:validate_vat_format`,
            params.message,
            trace.traceparent
          );
          hops.push({
            target: "mcp",
            skillId: `mcp:${mcpBridge.transport.id}:validate_vat_format`,
            durationMs: Math.max(1, Date.now() - h4Start),
            status: vatRes.isError ? "failed" : "completed",
          });

          const bundleArtifact = {
            name: "federated-onboarding-audit-bundle",
            description: "Consolidated multi-protocol Artifact across MCP and n8n bridges",
            parts: [
              {
                type: "data" as const,
                data: {
                  pipeline: "orchestrator:onboard-and-audit",
                  hops,
                  sanctions: stepOutputs.sanctions ?? null,
                  contractClauses: stepOutputs.clauses ?? null,
                  vatVerification: vatRes.artifact.parts[0] ?? null,
                  onboardingCertificate: n8nResult.artifact?.parts[0] ?? null,
                },
              },
            ],
            lastChunk: true,
          };
          task = TaskStateMachine.appendArtifact(task, bundleArtifact);
          emit?.({ type: "artifact", event: { id: task.id, artifact: bundleArtifact } });
          task = TaskStateMachine.transition(task, "completed", {
            message: {
              role: "agent",
              parts: [
                {
                  type: "text",
                  text: `Composite pipeline completed in ${hops.length} hops (${n8nResult.summaryText}).`,
                },
              ],
            },
            metadataPatch: { activeSkillId: selectedSkill.id, hops, route: routeBreakdown },
          });
          this.metrics.tasksCompleted += 1;
        } else {
          task = TaskStateMachine.transition(task, "failed", {
            message: { role: "agent", parts: [{ type: "text", text: n8nResult.summaryText }] },
            metadataPatch: { activeSkillId: selectedSkill.id, hops, route: routeBreakdown },
          });
          this.metrics.tasksFailed += 1;
        }
      }
    } else if (selectedSkill.id.startsWith("mcp:")) {
      targetType = "mcp";
      const bridge = this.mcpBridges.find((b) => selectedSkill!.id.startsWith(`mcp:${b.transport.id}:`));
      if (!bridge) {
        task = TaskStateMachine.transition(task, "failed", {
          message: { role: "agent", parts: [{ type: "text", text: `MCP bridge unavailable for ${selectedSkill.id}` }] },
        });
        this.metrics.tasksFailed += 1;
        await this.store.set(task);
        emit?.({ type: "status", event: { id: task.id, status: task.status, final: true } });
        return task;
      }

      const hStart = Date.now();
      const mcpResult = await bridge.invokeSkill(selectedSkill.id, params.message, trace.traceparent);
      hops.push({
        target: "mcp",
        skillId: selectedSkill.id,
        durationMs: Math.max(1, Date.now() - hStart),
        status: mcpResult.isError ? "failed" : "completed",
      });
      task = TaskStateMachine.appendArtifact(task, mcpResult.artifact);
      emit?.({ type: "artifact", event: { id: task.id, artifact: mcpResult.artifact } });

      const nextState = mcpResult.isError ? "failed" : "completed";
      task = TaskStateMachine.transition(task, nextState, {
        message: { role: "agent", parts: [{ type: "text", text: mcpResult.summaryText }] },
        metadataPatch: { activeSkillId: selectedSkill.id, hops, route: routeBreakdown },
      });
      if (nextState === "completed") this.metrics.tasksCompleted += 1;
      else this.metrics.tasksFailed += 1;
    } else if (this.n8nBridge.hasSkill(selectedSkill.id)) {
      targetType = "n8n";
      const hStart = Date.now();
      const n8nResult = await this.n8nBridge.execute({
        skillId: selectedSkill.id,
        taskId: task.id,
        sessionId: task.sessionId,
        message: params.message,
        priorPendingData,
        callbackUrl: options?.callbackBaseUrl
          ? `${options.callbackBaseUrl.replace(/\/$/, "")}/webhooks/n8n/${task.id}`
          : undefined,
        traceParent: trace.traceparent,
      });
      hops.push({
        target: "n8n",
        skillId: selectedSkill.id,
        durationMs: Math.max(1, Date.now() - hStart),
        status: n8nResult.outcome,
      });

      if (n8nResult.outcome === "input-required") {
        const pendingWithHops = {
          ...(n8nResult.pendingData ?? {}),
          __priorHops: hops,
        };
        const continuationToken = issueContinuationToken(
          {
            taskId: task.id,
            sessionId: task.sessionId,
            skillId: selectedSkill.id,
            pendingData: pendingWithHops,
            statusHistory: task.statusHistory ?? [task.status],
            history: task.history ?? [],
          },
          this.getSigningSecret()
        );

        task = TaskStateMachine.transition(task, "input-required", {
          message: {
            role: "agent",
            parts: [
              { type: "text", text: n8nResult.prompt ?? "Additional input required." },
              {
                type: "data",
                data: {
                  requiredFields: n8nResult.requiredFields ?? [],
                  pendingData: n8nResult.pendingData ?? {},
                },
              },
            ],
          },
          metadataPatch: {
            activeSkillId: selectedSkill.id,
            pendingData: pendingWithHops,
            requiredFields: n8nResult.requiredFields ?? [],
            a2a_resume_token: continuationToken,
            hops,
            route: routeBreakdown,
          },
        });
        this.metrics.tasksInputRequired += 1;
      } else if (n8nResult.outcome === "completed") {
        if (n8nResult.artifact) {
          task = TaskStateMachine.appendArtifact(task, n8nResult.artifact);
          emit?.({ type: "artifact", event: { id: task.id, artifact: n8nResult.artifact } });
        }
        task = TaskStateMachine.transition(task, "completed", {
          message: { role: "agent", parts: [{ type: "text", text: n8nResult.summaryText }] },
          metadataPatch: { activeSkillId: selectedSkill.id, hops, route: routeBreakdown },
        });
        this.metrics.tasksCompleted += 1;
      } else {
        task = TaskStateMachine.transition(task, "failed", {
          message: { role: "agent", parts: [{ type: "text", text: n8nResult.summaryText }] },
          metadataPatch: { activeSkillId: selectedSkill.id, hops, route: routeBreakdown },
        });
        this.metrics.tasksFailed += 1;
      }
    } else if (this.peerSkillIndex.has(selectedSkill.id)) {
      targetType = "a2a-peer";
      const peer = this.peerSkillIndex.get(selectedSkill.id)!;
      const hStart = Date.now();
      const remoteTask = await this.forwardToRemotePeer(peer, params, trace.traceparent);
      hops.push({
        target: "a2a-peer",
        skillId: selectedSkill.id,
        durationMs: Math.max(1, Date.now() - hStart),
        status: remoteTask.status.state,
      });
      for (const art of remoteTask.artifacts ?? []) {
        task = TaskStateMachine.appendArtifact(task, art);
        emit?.({ type: "artifact", event: { id: task.id, artifact: art } });
      }
      const nextState = isTerminalState(remoteTask.status.state)
        ? remoteTask.status.state
        : remoteTask.status.state === "input-required"
          ? "input-required"
          : "completed";
      task = TaskStateMachine.transition(task, nextState, {
        message: remoteTask.status.message,
        metadataPatch: { activeSkillId: selectedSkill.id, delegatedPeer: peer.id, hops },
      });
      if (nextState === "completed") this.metrics.tasksCompleted += 1;
      else if (nextState === "input-required") this.metrics.tasksInputRequired += 1;
      else this.metrics.tasksFailed += 1;
    } else {
      const artifact = {
        name: "orchestrator-routing-plan",
        description: "Federation skill routing summary",
        parts: [
          {
            type: "data" as const,
            data: {
              selectedSkill: selectedSkill.id,
              route: routeBreakdown ?? { selectedSkillId: selectedSkill.id },
              inputSummary: extractTextSummary(params.message),
            },
          },
        ],
        lastChunk: true,
      };
      hops.push({
        target: "orchestrator",
        skillId: selectedSkill.id,
        durationMs: Math.max(1, Date.now() - started),
        status: "completed",
      });
      task = TaskStateMachine.appendArtifact(task, artifact);
      emit?.({ type: "artifact", event: { id: task.id, artifact } });
      task = TaskStateMachine.transition(task, "completed", {
        message: {
          role: "agent",
          parts: [{ type: "text", text: `Orchestrator routed task via '${selectedSkill.id}'.` }],
        },
        metadataPatch: { activeSkillId: selectedSkill.id, hops, route: routeBreakdown },
      });
      this.metrics.tasksCompleted += 1;
    }

    await this.store.set(task);
    emit?.({
      type: "status",
      event: {
        id: task.id,
        status: task.status,
        final: isTerminalState(task.status.state) || task.status.state === "input-required",
      },
    });

    await this.dispatchPushNotificationIfConfigured(task);

    this.recordTrace({
      traceId: trace.traceId,
      traceparent: trace.traceparent,
      taskId: task.id,
      skillId: selectedSkill.id,
      targetType,
      startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      state: task.status.state,
      hops,
      summary: {
        skillId: selectedSkill.id,
        state: task.status.state,
        artifacts: task.artifacts?.length ?? 0,
        input: extractMessagePreview(params.message),
      },
    });

    return task;
  }

  private async forwardToRemotePeer(
    peer: RemoteA2APeerConfig,
    params: ReturnType<typeof TaskSendParamsSchema.parse>,
    traceparent: string
  ): Promise<Task> {
    const breaker = this.peerBreakers.get(peer.id)!;
    if (!breaker.canExecute()) {
      throw new A2AProtocolError(
        A2A_ERROR_CODES.INTERNAL_ERROR,
        `Circuit breaker open for remote A2A peer '${peer.id}'`
      );
    }

    const base = peer.url.replace(/\/$/, "");
    const res = await fetch(`${base}/api/a2a`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        traceparent,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: `fwd-${params.id}`,
        method: "tasks/send",
        params,
      }),
      signal: AbortSignal.timeout(peer.timeoutMs ?? 8000),
    });

    if (!res.ok) {
      breaker.recordFailure();
      throw new A2AProtocolError(
        A2A_ERROR_CODES.INTERNAL_ERROR,
        `Remote A2A peer '${peer.id}' returned HTTP ${res.status}`
      );
    }
    const json = (await res.json()) as JsonRpcResponse;
    if (json.error) {
      breaker.recordFailure();
      throw new A2AProtocolError(json.error.code, json.error.message, json.error.data);
    }
    breaker.recordSuccess();
    return json.result as Task;
  }

  private async dispatchPushNotificationIfConfigured(task: Task): Promise<void> {
    const pushConfig = await this.store.getPushConfig(task.id);
    if (!pushConfig) return;

    const payload = JSON.stringify({
      event: "task.status",
      taskId: task.id,
      status: task.status,
    });
    const secret = pushConfig.token ?? this.getSigningSecret();
    const signature = signWebhookPayload(payload, secret);

    try {
      await fetch(pushConfig.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-A2A-Webhook-Signature": signature,
        },
        body: payload,
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Push notifications are best-effort
    }
  }

  public async handleN8nCallback(
    taskId: string,
    payload: { approvalDecision?: string; vatId?: string; approverEmail?: string }
  ): Promise<Task> {
    const task = await this.store.get(taskId);
    if (!task) {
      throw new A2AProtocolError(A2A_ERROR_CODES.TASK_NOT_FOUND, `Task '${taskId}' not found`);
    }
    if (task.status.state !== "input-required") {
      throw new A2AProtocolError(
        A2A_ERROR_CODES.INVALID_STATE_TRANSITION,
        `Task '${taskId}' is in state '${task.status.state}', expected 'input-required'`
      );
    }
    return await this.executeTask({
      id: task.id,
      sessionId: task.sessionId,
      message: {
        role: "user",
        parts: [{ type: "data", data: payload }],
      },
    });
  }

  public async close(): Promise<void> {
    for (const bridge of this.mcpBridges) {
      await bridge.transport.close?.();
    }
  }
}

function extractMessagePreview(message: Message): Record<string, unknown> {
  return {
    role: message.role,
    partCount: message.parts.length,
    preview: extractTextSummary(message).slice(0, 140),
  };
}
