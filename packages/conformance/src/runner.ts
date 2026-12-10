import { verifyAgentCardSignature } from "@a2amesh/auth";
import {
  A2A_ERROR_CODES,
  AgentCardSchema,
  JsonRpcResponseSchema,
  TaskArtifactUpdateEventSchema,
  TaskSchema,
  TaskStatusUpdateEventSchema,
  isTerminalState,
  type AgentCard,
  type Task,
} from "@a2amesh/protocol";
import { assertSafeTargetUrl } from "./ssrf.js";

export type CheckStatus = "PASS" | "WARN" | "FAIL" | "SKIP";

export interface ConformanceCheckResult {
  id: string;
  name: string;
  status: CheckStatus;
  durationMs: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface ConformanceReport {
  targetUrl: string;
  startedAt: string;
  durationMs: number;
  score: number;
  passed: number;
  warned: number;
  failed: number;
  skipped: number;
  agentCard?: AgentCard;
  checks: ConformanceCheckResult[];
}

export interface RunConformanceOptions {
  targetUrl: string;
  allowPrivate?: boolean;
  strict?: boolean;
  hitlProbe?: boolean;
  jwsPublicKeyPem?: string;
  jwsSecret?: string;
  authorization?: string;
  timeoutMs?: number;
}

export function validateAgentCardDocument(
  rawCard: unknown,
  options?: { jwsPublicKeyPem?: string; jwsSecret?: string; compactJws?: string; strict?: boolean }
): ConformanceReport {
  const started = Date.now();
  const checks: ConformanceCheckResult[] = [];
  const parsed = AgentCardSchema.safeParse(rawCard);

  if (!parsed.success) {
    checks.push({
      id: "discovery.schema",
      name: "AgentCard Schema Validation",
      status: "FAIL",
      durationMs: Date.now() - started,
      message: "AgentCard failed canonical Zod schema validation",
      details: parsed.error.flatten(),
    });
    return finalizeReport("inline-agent-card", started, checks);
  }

  const card = parsed.data;
  checks.push({
    id: "discovery.schema",
    name: "AgentCard Schema Validation",
    status: "PASS",
    durationMs: Date.now() - started,
    message: `Valid AgentCard '${card.name}' v${card.version} with ${card.skills.length} skill(s)`,
    details: { capabilities: card.capabilities, skillCount: card.skills.length },
  });

  const sigStart = Date.now();
  const hasSignatures = Boolean(card.signatures?.length || options?.compactJws);
  if (!hasSignatures) {
    checks.push({
      id: "security.jws",
      name: "JWS Cryptographic Integrity",
      status: options?.strict ? "FAIL" : "WARN",
      durationMs: Date.now() - sigStart,
      message: "AgentCard is unsigned (no JWS signature found)",
    });
  } else if (options?.jwsPublicKeyPem || options?.jwsSecret) {
    const res = verifyAgentCardSignature(card, {
      publicKeyPem: options.jwsPublicKeyPem,
      secret: options.jwsSecret,
      compactJws: options.compactJws,
    });
    checks.push({
      id: "security.jws",
      name: "JWS Cryptographic Integrity",
      status: res.valid ? "PASS" : "FAIL",
      durationMs: Date.now() - sigStart,
      message: res.valid
        ? `Verified JWS signature (${res.alg ?? "unknown"}, kid=${res.keyId ?? "default"})`
        : `Signature verification failed: ${res.reason}`,
    });
  } else {
    checks.push({
      id: "security.jws",
      name: "JWS Cryptographic Integrity",
      status: "PASS",
      durationMs: Date.now() - sigStart,
      message: `Present JWS signature (${card.signatures?.length ?? 1} signature entry)`,
      details: { signatures: card.signatures?.map((s) => s.header) },
    });
  }

  return finalizeReport("inline-agent-card", started, checks, card);
}

export async function runConformanceSuite(
  options: RunConformanceOptions
): Promise<ConformanceReport> {
  const started = Date.now();
  const checks: ConformanceCheckResult[] = [];
  const timeoutMs = options.timeoutMs ?? 8000;

  let baseUrl: URL;
  try {
    baseUrl = await assertSafeTargetUrl(options.targetUrl, options.allowPrivate);
  } catch (error) {
    checks.push({
      id: "discovery.ssrf",
      name: "Target URL Validation & SSRF Guard",
      status: "FAIL",
      durationMs: Date.now() - started,
      message: error instanceof Error ? error.message : "Blocked target URL",
    });
    return finalizeReport(options.targetUrl, started, checks);
  }

  const originBase = baseUrl.toString().replace(/\/$/, "");
  const cardUrl = originBase.endsWith("agent.json")
    ? originBase
    : `${originBase}/.well-known/agent.json`;

  // 1. Discovery Fetch
  let rawCard: unknown;
  let compactJwsHeader: string | undefined;
  let corsHeader: string | null = null;
  const fetchStart = Date.now();

  try {
    const res = await fetch(cardUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    corsHeader = res.headers.get("access-control-allow-origin");
    compactJwsHeader = res.headers.get("x-a2a-signature") ?? undefined;
    if (!res.ok) {
      checks.push({
        id: "discovery.fetch",
        name: "Discovery Endpoint (/.well-known/agent.json)",
        status: "FAIL",
        durationMs: Date.now() - fetchStart,
        message: `GET ${cardUrl} returned HTTP ${res.status}`,
      });
      return finalizeReport(options.targetUrl, started, checks);
    }
    rawCard = await res.json();
    checks.push({
      id: "discovery.fetch",
      name: "Discovery Endpoint (/.well-known/agent.json)",
      status: "PASS",
      durationMs: Date.now() - fetchStart,
      message: `HTTP 200 JSON from ${cardUrl}${corsHeader ? ` (CORS: ${corsHeader})` : ""}`,
    });
  } catch (error) {
    checks.push({
      id: "discovery.fetch",
      name: "Discovery Endpoint (/.well-known/agent.json)",
      status: "FAIL",
      durationMs: Date.now() - fetchStart,
      message: error instanceof Error ? error.message : "Failed to fetch discovery card",
    });
    return finalizeReport(options.targetUrl, started, checks);
  }

  // 2 & 3. Schema + JWS Check
  const docReport = validateAgentCardDocument(rawCard, {
    jwsPublicKeyPem: options.jwsPublicKeyPem,
    jwsSecret: options.jwsSecret,
    compactJws: compactJwsHeader,
    strict: options.strict,
  });
  checks.push(...docReport.checks);

  if (!docReport.agentCard) {
    return finalizeReport(options.targetUrl, started, checks);
  }
  const card = docReport.agentCard;

  try {
    await assertSafeTargetUrl(card.url, options.allowPrivate);
  } catch (error) {
    checks.push({
      id: "rpc.endpoint_ssrf",
      name: "Declared RPC Endpoint Safety",
      status: "FAIL",
      durationMs: 0,
      message: error instanceof Error ? error.message : "AgentCard url rejected by SSRF guard",
    });
    return finalizeReport(options.targetUrl, started, checks, card);
  }

  const rpcHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.authorization ? { Authorization: options.authorization } : {}),
  };

  async function callRpc(payload: unknown): Promise<{ status: number; body: unknown; rawText: string }> {
    const res = await fetch(card.url, {
      method: "POST",
      headers: rpcHeaders,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const rawText = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(rawText);
    } catch {
      body = null;
    }
    return { status: res.status, body, rawText };
  }

  // 4. JSON-RPC 2.0 Error Handling
  const errStart = Date.now();
  let errorResponsesText = "";
  try {
    const unknownRes = await callRpc({ jsonrpc: "2.0", id: "chk-1", method: "a2a/unknownMethod" });
    const badParamsRes = await callRpc({
      jsonrpc: "2.0",
      id: "chk-2",
      method: "tasks/send",
      params: { invalid: true },
    });
    const missingTaskRes = await callRpc({
      jsonrpc: "2.0",
      id: "chk-3",
      method: "tasks/get",
      params: { id: "nonexistent-task-99999" },
    });

    errorResponsesText = `${unknownRes.rawText}\n${badParamsRes.rawText}\n${missingTaskRes.rawText}`;

    const uParsed = JsonRpcResponseSchema.safeParse(unknownRes.body);
    const bParsed = JsonRpcResponseSchema.safeParse(badParamsRes.body);
    const mParsed = JsonRpcResponseSchema.safeParse(missingTaskRes.body);

    const uCode = uParsed.success ? uParsed.data.error?.code : undefined;
    const bCode = bParsed.success ? bParsed.data.error?.code : undefined;
    const mCode = mParsed.success ? mParsed.data.error?.code : undefined;

    const ok =
      uCode === A2A_ERROR_CODES.METHOD_NOT_FOUND &&
      bCode === A2A_ERROR_CODES.INVALID_PARAMS &&
      mCode === A2A_ERROR_CODES.TASK_NOT_FOUND;

    checks.push({
      id: "rpc.errors",
      name: "JSON-RPC 2.0 Error Semantics",
      status: ok ? "PASS" : "FAIL",
      durationMs: Date.now() - errStart,
      message: ok
        ? "Returned -32601 (MethodNotFound), -32602 (InvalidParams), and -32001 (TaskNotFound)"
        : `Unexpected error codes: unknown=${uCode}, badParams=${bCode}, missingTask=${mCode}`,
    });
  } catch (error) {
    checks.push({
      id: "rpc.errors",
      name: "JSON-RPC 2.0 Error Semantics",
      status: "FAIL",
      durationMs: Date.now() - errStart,
      message: error instanceof Error ? error.message : "RPC error probe failed",
    });
  }

  // 5. Task Send & Idempotent Get
  const sendStart = Date.now();
  const probeSkill =
    card.skills.find((s) => s.id.startsWith("mcp:")) ??
    card.skills.find((s) => !s.id.startsWith("n8n:")) ??
    card.skills[0];
  const probeTaskId = `chk-task-${Date.now()}`;
  let sentTask: Task | null = null;

  try {
    const sendRes = await callRpc({
      jsonrpc: "2.0",
      id: "chk-send",
      method: "tasks/send",
      params: {
        id: probeTaskId,
        sessionId: "conformance-session",
        message: {
          role: "user",
          parts: [
            {
              type: "data",
              data: {
                skillId: probeSkill.id,
                vatId: "DE123456789",
                vendorName: "Nordic Cloud GmbH",
                country: "DE",
                contractValueEur: 5000,
              },
            },
          ],
        },
      },
    });

    const rpc = JsonRpcResponseSchema.safeParse(sendRes.body);
    const parsedTask = rpc.success ? TaskSchema.safeParse(rpc.data.result) : null;

    if (!parsedTask || !parsedTask.success) {
      checks.push({
        id: "fsm.send_and_get",
        name: "Task Dispatch & Idempotent Retrieval",
        status: "FAIL",
        durationMs: Date.now() - sendStart,
        message: "tasks/send did not return a valid A2A Task object",
      });
    } else {
      sentTask = parsedTask.data;
      const getRes = await callRpc({
        jsonrpc: "2.0",
        id: "chk-get",
        method: "tasks/get",
        params: { id: probeTaskId },
      });
      const getRpc = JsonRpcResponseSchema.safeParse(getRes.body);
      const getTask = getRpc.success ? TaskSchema.safeParse(getRpc.data.result) : null;

      if (getTask?.success && getTask.data.id === sentTask.id) {
        checks.push({
          id: "fsm.send_and_get",
          name: "Task Dispatch & Idempotent Retrieval",
          status: "PASS",
          durationMs: Date.now() - sendStart,
          message: `Task '${sentTask.id}' reached '${sentTask.status.state}' and matched tasks/get`,
        });
      } else {
        checks.push({
          id: "fsm.send_and_get",
          name: "Task Dispatch & Idempotent Retrieval",
          status: "WARN",
          durationMs: Date.now() - sendStart,
          message: `tasks/send returned '${sentTask.status.state}', but tasks/get did not retain task state (stateless store)`,
        });
      }
    }
  } catch (error) {
    checks.push({
      id: "fsm.send_and_get",
      name: "Task Dispatch & Idempotent Retrieval",
      status: "FAIL",
      durationMs: Date.now() - sendStart,
      message: error instanceof Error ? error.message : "tasks/send probe failed",
    });
  }

  // 6. Terminal Cancel Guard
  if (sentTask && isTerminalState(sentTask.status.state)) {
    const cancelStart = Date.now();
    try {
      const cancelRes = await callRpc({
        jsonrpc: "2.0",
        id: "chk-cancel",
        method: "tasks/cancel",
        params: { id: sentTask.id },
      });
      const parsed = JsonRpcResponseSchema.safeParse(cancelRes.body);
      const code = parsed.success ? parsed.data.error?.code : undefined;
      checks.push({
        id: "fsm.cancel_terminal",
        name: "Terminal State Cancel Guard",
        status:
          code === A2A_ERROR_CODES.TASK_NOT_CANCELABLE || code === A2A_ERROR_CODES.TASK_NOT_FOUND
            ? "PASS"
            : "FAIL",
        durationMs: Date.now() - cancelStart,
        message:
          code === A2A_ERROR_CODES.TASK_NOT_CANCELABLE
            ? "Rejected cancel on terminal task with -32002 (TaskNotCancelable)"
            : `Cancel returned code ${code ?? "none"}`,
      });
    } catch (error) {
      checks.push({
        id: "fsm.cancel_terminal",
        name: "Terminal State Cancel Guard",
        status: "FAIL",
        durationMs: Date.now() - cancelStart,
        message: error instanceof Error ? error.message : "tasks/cancel probe failed",
      });
    }
  }

  // 7. SSE Streaming Contract
  if (card.capabilities.streaming) {
    const sseStart = Date.now();
    try {
      const sseRes = await fetch(card.url, {
        method: "POST",
        headers: {
          ...rpcHeaders,
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "chk-sse",
          method: "tasks/sendSubscribe",
          params: {
            id: `chk-sse-${Date.now()}`,
            sessionId: "conformance-sse",
            message: {
              role: "user",
              parts: [
                {
                  type: "data",
                  data: {
                    skillId: probeSkill.id,
                    vatId: "DE123456789",
                    vendorName: "Nordic Cloud GmbH",
                    country: "DE",
                    contractValueEur: 5000,
                  },
                },
              ],
            },
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const bodyText = await sseRes.text();
      const frames = bodyText
        .split(/\r?\n\r?\n/)
        .map((chunk) =>
          chunk
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("")
        )
        .filter(Boolean);

      let validFrames = 0;
      let sawFinal = false;

      for (const frame of frames) {
        const parsedFrame = JSON.parse(frame) as { result?: unknown };
        const candidate = parsedFrame.result ?? parsedFrame;
        const statusEv = TaskStatusUpdateEventSchema.safeParse(candidate);
        const artEv = TaskArtifactUpdateEventSchema.safeParse(candidate);
        if (statusEv.success) {
          validFrames += 1;
          if (statusEv.data.final) sawFinal = true;
        } else if (artEv.success) {
          validFrames += 1;
        }
      }

      checks.push({
        id: "sse.subscribe",
        name: "SSE Streaming (tasks/sendSubscribe)",
        status: validFrames > 0 && sawFinal ? "PASS" : "FAIL",
        durationMs: Date.now() - sseStart,
        message:
          validFrames > 0 && sawFinal
            ? `Streamed ${validFrames} valid SSE frame(s) ending with final=true`
            : `Invalid SSE stream (validFrames=${validFrames}, sawFinal=${sawFinal})`,
      });
    } catch (error) {
      checks.push({
        id: "sse.subscribe",
        name: "SSE Streaming (tasks/sendSubscribe)",
        status: "FAIL",
        durationMs: Date.now() - sseStart,
        message: error instanceof Error ? error.message : "SSE probe failed",
      });
    }
  }

  // 8. Optional HITL input-required round-trip
  const hitlSkill = card.skills.find((s) => s.id.startsWith("n8n:"));
  if (options.hitlProbe && hitlSkill) {
    const hitlStart = Date.now();
    const hitlTaskId = `chk-hitl-${Date.now()}`;
    try {
      const pauseRes = await callRpc({
        jsonrpc: "2.0",
        id: "chk-hitl-1",
        method: "tasks/send",
        params: {
          id: hitlTaskId,
          sessionId: "conformance-hitl",
          message: {
            role: "user",
            parts: [
              {
                type: "data",
                data: {
                  skillId: hitlSkill.id,
                  vendorName: "Nordic Cloud GmbH",
                  country: "DE",
                  contractValueEur: 24500,
                },
              },
            ],
          },
        },
      });
      const pauseRpc = JsonRpcResponseSchema.safeParse(pauseRes.body);
      const pauseTask = pauseRpc.success ? TaskSchema.safeParse(pauseRpc.data.result) : null;

      if (!pauseTask?.success || pauseTask.data.status.state !== "input-required") {
        checks.push({
          id: "fsm.hitl_roundtrip",
          name: "HITL input-required Pause & Resume",
          status: "FAIL",
          durationMs: Date.now() - hitlStart,
          message: `Expected 'input-required', got '${pauseTask?.success ? pauseTask.data.status.state : "invalid"}'`,
        });
      } else {
        const resumeToken = pauseTask.data.metadata?.a2a_resume_token;
        const resumeRes = await callRpc({
          jsonrpc: "2.0",
          id: "chk-hitl-2",
          method: "tasks/send",
          params: {
            id: hitlTaskId,
            sessionId: "conformance-hitl",
            message: {
              role: "user",
              parts: [
                {
                  type: "data",
                  data: {
                    vatId: "DE123456789",
                    approvalDecision: "approved",
                    approverEmail: "auditor@example.com",
                  },
                },
              ],
            },
            ...(typeof resumeToken === "string"
              ? { metadata: { a2a_resume_token: resumeToken } }
              : {}),
          },
        });
        const resumeRpc = JsonRpcResponseSchema.safeParse(resumeRes.body);
        const resumeTask = resumeRpc.success ? TaskSchema.safeParse(resumeRpc.data.result) : null;
        const ok =
          resumeTask?.success &&
          resumeTask.data.status.state === "completed" &&
          (resumeTask.data.artifacts?.length ?? 0) > 0;

        checks.push({
          id: "fsm.hitl_roundtrip",
          name: "HITL input-required Pause & Resume",
          status: ok ? "PASS" : "FAIL",
          durationMs: Date.now() - hitlStart,
          message: ok
            ? `Paused in 'input-required' and resumed to 'completed' with ${resumeTask!.data.artifacts!.length} artifact(s)`
            : `Resume failed; state=${resumeTask?.success ? resumeTask.data.status.state : "invalid"}`,
        });
      }
    } catch (error) {
      checks.push({
        id: "fsm.hitl_roundtrip",
        name: "HITL input-required Pause & Resume",
        status: "FAIL",
        durationMs: Date.now() - hitlStart,
        message: error instanceof Error ? error.message : "HITL probe failed",
      });
    }
  }

  // 9. Information Disclosure Check
  const secStart = Date.now();
  const leaksStack = /\bat\s+[A-Za-z0-9_.]+\s+\(.*:\d+:\d+\)/.test(errorResponsesText);
  const leaksBearer = /Bearer\s+[A-Za-z0-9._-]{12,}/.test(errorResponsesText);
  checks.push({
    id: "security.redaction",
    name: "Error Stack & Credential Redaction",
    status: !leaksStack && !leaksBearer ? "PASS" : "FAIL",
    durationMs: Date.now() - secStart,
    message:
      !leaksStack && !leaksBearer
        ? "Error responses contain no leaked stack traces or bearer credentials"
        : "Detected unredacted stack trace or bearer token in error output",
  });

  return finalizeReport(options.targetUrl, started, checks, card);
}

function finalizeReport(
  targetUrl: string,
  started: number,
  checks: ConformanceCheckResult[],
  agentCard?: AgentCard
): ConformanceReport {
  const passed = checks.filter((c) => c.status === "PASS").length;
  const warned = checks.filter((c) => c.status === "WARN").length;
  const failed = checks.filter((c) => c.status === "FAIL").length;
  const skipped = checks.filter((c) => c.status === "SKIP").length;
  const weightTotal = passed + warned + failed;
  const score =
    weightTotal === 0 ? 0 : Math.round(((passed + warned * 0.5) / weightTotal) * 100);

  return {
    targetUrl,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    score,
    passed,
    warned,
    failed,
    skipped,
    ...(agentCard ? { agentCard } : {}),
    checks,
  };
}
