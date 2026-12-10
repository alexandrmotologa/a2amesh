"use client";

import { useCallback, useEffect, useState } from "react";
import type { GatewayMetrics, TraceHop, TraceRecord } from "@a2amesh/bridge";
import type {
  AgentCard,
  Artifact,
  Task,
  TaskArtifactUpdateEvent,
  TaskState,
  TaskStatus,
  TaskStatusUpdateEvent,
} from "@a2amesh/protocol";
import { ConfigGeneratorPanel } from "./ConfigGeneratorPanel";
import { ConformancePanel } from "./ConformancePanel";
import { SkillRouterPanel } from "./SkillRouterPanel";
import { TopologyView } from "./TopologyView";
import { WireInspector, type WireFrameEntry } from "./WireInspector";

interface WorkbenchProps {
  initialCard: AgentCard;
  initialSignature: string;
}

const PRESETS = [
  {
    id: "composite-pipeline",
    label: "Composite Pipeline (MCP + n8n)",
    skillId: "orchestrator:onboard-and-audit",
    vendorName: "Nordic Cloud GmbH",
    country: "DE",
    contractValueEur: 24500,
    vatId: "",
  },
  {
    id: "n8n-hitl",
    label: "Vendor Onboarding (HITL >= 10k)",
    skillId: "n8n:vendor-onboarding",
    vendorName: "Nordic Cloud GmbH",
    country: "DE",
    contractValueEur: 24500,
    vatId: "",
  },
  {
    id: "mcp-vat",
    label: "EU VAT Check (MCP)",
    skillId: "mcp:compliance:validate_vat_format",
    vendorName: "Nordic Cloud GmbH",
    country: "DE",
    contractValueEur: 5000,
    vatId: "DE123456789",
  },
] as const;

type AuthMode = "anonymous" | "full" | "readonly" | "expired";

interface RouteBreakdown {
  selectedSkillId: string;
  score: number;
  bm25: number;
  tagOverlap: number;
  scopePenalty: number;
}

export function Workbench({ initialCard, initialSignature }: WorkbenchProps) {
  const [activeTab, setActiveTab] = useState<"lab" | "router" | "conformance" | "config">("lab");
  const [origin, setOrigin] = useState("https://a2amesh.vercel.app");

  // Routing & Auth controls
  const [routingMode, setRoutingMode] = useState<"explicit" | "auto">("explicit");
  const [naturalPrompt, setNaturalPrompt] = useState(
    "Validate European VAT DE123456789 and check vendor compliance"
  );
  const [authMode, setAuthMode] = useState<AuthMode>("anonymous");
  const [bearerToken, setBearerToken] = useState<string | null>(null);
  const [authLabel, setAuthLabel] = useState<string>("No token (public demo)");

  // Task dispatcher state
  const [skillId, setSkillId] = useState<string>("orchestrator:onboard-and-audit");
  const [vendorName, setVendorName] = useState("Nordic Cloud GmbH");
  const [country, setCountry] = useState("DE");
  const [contractValueEur, setContractValueEur] = useState(24500);
  const [vatId, setVatId] = useState("");
  const [taskState, setTaskState] = useState<TaskState | "idle">("idle");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeSessionId] = useState<string>("sess-workbench-1");
  const [resumeToken, setResumeToken] = useState<string | null>(null);
  const [hitlPrompt, setHitlPrompt] = useState<string | null>(null);
  const [resumeVatId, setResumeVatId] = useState("DE123456789");
  const [approvalDecision, setApprovalDecision] = useState<"approved" | "rejected">("approved");
  const [approverEmail, setApproverEmail] = useState("compliance@nordiccloud.example");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [frames, setFrames] = useState<WireFrameEntry[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [hops, setHops] = useState<TraceHop[]>([]);
  const [statusHistory, setStatusHistory] = useState<TaskStatus[]>([]);
  const [routeBreakdown, setRouteBreakdown] = useState<RouteBreakdown | null>(null);

  // Telemetry state
  const [metrics, setMetrics] = useState<GatewayMetrics | null>(null);
  const [traces, setTraces] = useState<TraceRecord[]>([]);

  const refreshTelemetry = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) return;
      const json = (await res.json()) as {
        metrics?: GatewayMetrics;
        traces?: TraceRecord[];
      };
      if (json.metrics) setMetrics(json.metrics);
      if (json.traces) setTraces(json.traces);
    } catch {
      // Ignore background telemetry failure
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
    void refreshTelemetry();
  }, [refreshTelemetry]);

  const activeTarget: "orchestrator" | "mcp" | "n8n" = skillId.startsWith("mcp:")
    ? "mcp"
    : skillId.startsWith("n8n:")
      ? "n8n"
      : "orchestrator";

  function appendFrame(
    direction: WireFrameEntry["direction"],
    label: string,
    payload: unknown
  ) {
    setFrames((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        direction,
        label,
        timestamp: new Date().toISOString().slice(11, 23),
        payload,
      },
      ...prev,
    ]);
  }

  function applyPreset(presetId: (typeof PRESETS)[number]["id"]) {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setRoutingMode("explicit");
    setSkillId(preset.skillId);
    setVendorName(preset.vendorName);
    setCountry(preset.country);
    setContractValueEur(preset.contractValueEur);
    setVatId(preset.vatId);
  }

  async function handleAuthModeChange(nextMode: AuthMode) {
    setAuthMode(nextMode);
    if (nextMode === "anonymous") {
      setBearerToken(null);
      setAuthLabel("No token (public demo)");
      return;
    }
    try {
      const res = await fetch("/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preset: nextMode }),
      });
      const json = (await res.json()) as {
        token: string;
        scopes: string[];
        ttlSeconds: number;
      };
      setBearerToken(json.token);
      setAuthLabel(
        nextMode === "expired"
          ? "Expired token (ttl=-60s)"
          : `Scopes: ${json.scopes.join(", ")}`
      );
    } catch {
      setBearerToken(null);
    }
  }

  async function syncTaskMetadata(taskId: string) {
    const getReq = {
      jsonrpc: "2.0",
      id: `rpc-get-${Date.now()}`,
      method: "tasks/get",
      params: { id: taskId },
    };
    const getRes = await fetch("/api/a2a", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(getReq),
    });
    const getJson = (await getRes.json()) as { result?: Task };
    const t = getJson.result;
    if (!t) return;

    if (t.statusHistory) setStatusHistory(t.statusHistory);
    if (Array.isArray(t.metadata?.hops)) {
      setHops(t.metadata.hops as TraceHop[]);
    }
    if (t.metadata?.route && typeof t.metadata.route === "object") {
      setRouteBreakdown(t.metadata.route as RouteBreakdown);
    }
    if (typeof t.metadata?.activeSkillId === "string") {
      setSkillId(t.metadata.activeSkillId);
    }
    if (typeof t.metadata?.a2a_resume_token === "string") {
      setResumeToken(t.metadata.a2a_resume_token);
    }
  }

  async function dispatchTask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setArtifacts([]);
    setHops([]);
    setStatusHistory([]);
    setRouteBreakdown(null);
    setHitlPrompt(null);
    setResumeToken(null);

    const newTaskId = `task-${Date.now().toString(36)}`;
    setActiveTaskId(newTaskId);

    const messageParts =
      routingMode === "auto"
        ? [{ type: "text" as const, text: naturalPrompt }]
        : [
            {
              type: "data" as const,
              data: {
                skillId,
                vendorName,
                country,
                contractValueEur,
                ...(vatId.trim() ? { vatId: vatId.trim() } : {}),
              },
            },
          ];

    const rpcRequest = {
      jsonrpc: "2.0",
      id: `rpc-${Date.now()}`,
      method: "tasks/sendSubscribe",
      params: {
        id: newTaskId,
        sessionId: activeSessionId,
        message: {
          role: "user",
          parts: messageParts,
        },
      },
    };

    appendFrame("outbound", "POST /api/a2a (tasks/sendSubscribe)", rpcRequest);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      if (bearerToken) {
        headers.Authorization = `Bearer ${bearerToken}`;
      }

      const response = await fetch("/api/a2a", {
        method: "POST",
        headers,
        body: JSON.stringify(rpcRequest),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Gateway returned HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const lines = chunk.split(/\r?\n/);
          const eventLine = lines.find((l) => l.startsWith("event:"));
          const dataLines = lines
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim())
            .join("");

          if (!dataLines) continue;
          const eventType = eventLine ? eventLine.slice(6).trim() : "message";
          const parsed = JSON.parse(dataLines) as {
            result?: TaskStatusUpdateEvent | TaskArtifactUpdateEvent;
            error?: { message: string };
          };

          if (parsed.error) {
            setErrorMsg(parsed.error.message);
            appendFrame("inbound", "SSE Error", parsed);
            continue;
          }

          if (eventType === "artifact" && parsed.result && "artifact" in parsed.result) {
            const artEv = parsed.result as TaskArtifactUpdateEvent;
            setArtifacts((prev) => [...prev, artEv.artifact]);
            appendFrame("sse", "TaskArtifactUpdateEvent", parsed);
          } else if (parsed.result && "status" in parsed.result) {
            const stEv = parsed.result as TaskStatusUpdateEvent;
            setTaskState(stEv.status.state);
            appendFrame("sse", `TaskStatusUpdateEvent (${stEv.status.state})`, parsed);
            if (stEv.status.state === "input-required") {
              const promptText = stEv.status.message?.parts.find(
                (p): p is { type: "text"; text: string } => p.type === "text"
              )?.text;
              setHitlPrompt(promptText ?? "Additional input required to continue workflow.");
            } else if (stEv.status.state === "failed") {
              const errText = stEv.status.message?.parts.find(
                (p): p is { type: "text"; text: string } => p.type === "text"
              )?.text;
              if (errText) setErrorMsg(errText);
            }
          }
        }
      }

      await syncTaskMetadata(newTaskId);
      await refreshTelemetry();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to dispatch task");
      setTaskState("failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleResumeHitl(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTaskId) return;
    setBusy(true);
    setErrorMsg(null);

    const resumeReq = {
      jsonrpc: "2.0",
      id: `rpc-resume-${Date.now()}`,
      method: "tasks/send",
      params: {
        id: activeTaskId,
        sessionId: activeSessionId,
        message: {
          role: "user",
          parts: [
            {
              type: "data",
              data: {
                vatId: resumeVatId.trim(),
                approvalDecision,
                approverEmail: approverEmail.trim(),
              },
            },
          ],
        },
        ...(resumeToken ? { metadata: { a2a_resume_token: resumeToken } } : {}),
      },
    };

    appendFrame("outbound", "POST /api/a2a (HITL Resume tasks/send)", resumeReq);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (bearerToken) {
        headers.Authorization = `Bearer ${bearerToken}`;
      }

      const res = await fetch("/api/a2a", {
        method: "POST",
        headers,
        body: JSON.stringify(resumeReq),
      });
      const json = (await res.json()) as { result?: Task; error?: { message: string } };
      appendFrame("inbound", "JSON-RPC Response (HITL Resume)", json);

      if (json.error) {
        setErrorMsg(json.error.message);
        return;
      }

      if (json.result) {
        setTaskState(json.result.status.state);
        if (json.result.statusHistory) setStatusHistory(json.result.statusHistory);
        if (Array.isArray(json.result.metadata?.hops)) {
          setHops(json.result.metadata.hops as TraceHop[]);
        }
        if (json.result.artifacts?.length) {
          setArtifacts(json.result.artifacts);
        }
        if (json.result.status.state !== "input-required") {
          setHitlPrompt(null);
          setResumeToken(null);
        } else {
          const promptText = json.result.status.message?.parts.find(
            (p): p is { type: "text"; text: string } => p.type === "text"
          )?.text;
          setHitlPrompt(promptText ?? "Validation failed. Correct input and resubmit.");
          if (typeof json.result.metadata?.a2a_resume_token === "string") {
            setResumeToken(json.result.metadata.a2a_resume_token);
          }
        }
      }
      await refreshTelemetry();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to resume task");
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelTask() {
    if (!activeTaskId) return;
    setBusy(true);
    const cancelReq = {
      jsonrpc: "2.0",
      id: `rpc-cancel-${Date.now()}`,
      method: "tasks/cancel",
      params: { id: activeTaskId },
    };
    appendFrame("outbound", "POST /api/a2a (tasks/cancel)", cancelReq);
    try {
      const res = await fetch("/api/a2a", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cancelReq),
      });
      const json = (await res.json()) as { result?: Task; error?: { message: string } };
      appendFrame("inbound", "JSON-RPC Response (tasks/cancel)", json);
      if (json.result) {
        setTaskState(json.result.status.state);
        if (json.result.statusHistory) setStatusHistory(json.result.statusHistory);
        setHitlPrompt(null);
      } else if (json.error) {
        setErrorMsg(json.error.message);
      }
      await refreshTelemetry();
    } finally {
      setBusy(false);
    }
  }

  const curlAuthHeader = bearerToken
    ? ` \\\n  -H "Authorization: Bearer ${bearerToken}"`
    : "";

  const curlCommand = `curl -sS -X POST ${origin}/api/a2a \\
  -H "Content-Type: application/json"${curlAuthHeader} \\
  -d '${JSON.stringify({
    jsonrpc: "2.0",
    id: "curl-1",
    method: "tasks/send",
    params: {
      id: activeTaskId ?? "task-curl-101",
      sessionId: activeSessionId,
      message: {
        role: "user",
        parts:
          routingMode === "auto"
            ? [{ type: "text", text: naturalPrompt }]
            : [
                {
                  type: "data",
                  data: {
                    skillId,
                    vendorName,
                    country,
                    contractValueEur,
                    ...(vatId.trim() ? { vatId: vatId.trim() } : {}),
                  },
                },
              ],
      },
    },
  })}'`;

  const canCancel =
    activeTaskId !== null &&
    taskState !== "idle" &&
    taskState !== "completed" &&
    taskState !== "failed" &&
    taskState !== "canceled";

  return (
    <div className="min-h-screen bg-[#090d16] text-[#f8fafc]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded focus:bg-[#22c55e] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#052e16]"
      >
        Skip to main content
      </a>
      <header className="border-b border-[#283548] bg-[#0b101b]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-base font-bold tracking-tight text-[#f8fafc]">
              a2amesh
            </h1>
            <span className="no-wrap-control rounded border border-[#475569] bg-[#111827] px-2 py-0.5 font-mono-tabular text-xs text-[#cbd5e1]">
              {initialCard.skills.length} skills
            </span>
            <a
              href="/.well-known/agent.json"
              target="_blank"
              rel="noreferrer"
              className="no-wrap-control rounded border border-[#475569] bg-[#111827] px-2.5 py-1 font-mono-tabular text-xs text-[#86efac] hover:border-[#22c55e] focus-visible:outline-2 focus-visible:outline-[#22c55e]"
            >
              /.well-known/agent.json
            </a>
          </div>

          <nav aria-label="Workbench sections" className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "lab", label: "Protocol Lab" },
                { id: "router", label: "Skill Router" },
                { id: "conformance", label: "Conformance Auditor" },
                { id: "config", label: "Bridge Config" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`no-wrap-control cursor-pointer rounded px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#22c55e] ${
                  activeTab === item.id
                    ? "bg-[#1e293b] text-[#f8fafc] border border-[#64748b]"
                    : "text-[#cbd5e1] hover:bg-[#172033] border border-transparent"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-[1400px] space-y-4 px-4 py-5">
        {activeTab === "lab" && (
          <>
            <TopologyView
              taskState={taskState}
              activeTarget={activeTarget}
              activeSkillId={skillId}
              hops={hops}
            />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-5">
                <section
                  aria-label="Dispatch A2A Task"
                  className="rounded-lg border border-[#283548] bg-[#111827] p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[#f8fafc]">
                      Dispatch A2A Task
                    </h2>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setRoutingMode("explicit")}
                        className={`no-wrap-control cursor-pointer rounded px-2 py-1 text-xs ${
                          routingMode === "explicit"
                            ? "bg-[#1e293b] text-[#f8fafc] border border-[#64748b]"
                            : "text-[#cbd5e1] border border-[#283548]"
                        }`}
                      >
                        Explicit Skill
                      </button>
                      <button
                        type="button"
                        onClick={() => setRoutingMode("auto")}
                        className={`no-wrap-control cursor-pointer rounded px-2 py-1 text-xs ${
                          routingMode === "auto"
                            ? "bg-[#1e293b] text-[#f8fafc] border border-[#64748b]"
                            : "text-[#cbd5e1] border border-[#283548]"
                        }`}
                      >
                        Auto BM25
                      </button>
                    </div>
                  </div>

                  {routingMode === "explicit" && (
                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyPreset(preset.id)}
                          className="no-wrap-control cursor-pointer rounded border border-[#475569] bg-[#0b101b] px-2.5 py-1 text-xs text-[#cbd5e1] hover:border-[#64748b] hover:text-[#f8fafc] focus-visible:outline-2 focus-visible:outline-[#22c55e]"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <form onSubmit={dispatchTask} className="space-y-3">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="auth-mode" className="text-xs font-medium text-[#cbd5e1]">
                        Caller Capability Token ({authLabel})
                      </label>
                      <select
                        id="auth-mode"
                        value={authMode}
                        onChange={(e) => void handleAuthModeChange(e.target.value as AuthMode)}
                        className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 text-xs text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
                      >
                        <option value="anonymous">Anonymous Playground (no Bearer header)</option>
                        <option value="full">Signed Token: Full Scopes (*)</option>
                        <option value="readonly">Signed Token: Read-Only (compliance:read)</option>
                        <option value="expired">Signed Token: Expired (ttl=-60s)</option>
                      </select>
                    </div>

                    {routingMode === "auto" ? (
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="natural-prompt" className="text-xs font-medium text-[#cbd5e1]">
                          Natural-Language Intent (TextPart)
                        </label>
                        <textarea
                          id="natural-prompt"
                          rows={3}
                          value={naturalPrompt}
                          onChange={(e) => setNaturalPrompt(e.target.value)}
                          className="w-full rounded border border-[#64748b] bg-[#0b101b] p-3 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
                        />
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="task-skill" className="text-xs font-medium text-[#cbd5e1]">
                            Target Skill
                          </label>
                          <select
                            id="task-skill"
                            value={skillId}
                            onChange={(e) => setSkillId(e.target.value)}
                            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 font-mono-tabular text-xs text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
                          >
                            {initialCard.skills.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.id}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="vendor-name" className="text-xs font-medium text-[#cbd5e1]">
                              Vendor Name
                            </label>
                            <input
                              id="vendor-name"
                              type="text"
                              value={vendorName}
                              onChange={(e) => setVendorName(e.target.value)}
                              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="contract-eur" className="text-xs font-medium text-[#cbd5e1]">
                              Contract Value (EUR)
                            </label>
                            <input
                              id="contract-eur"
                              type="number"
                              value={contractValueEur}
                              onChange={(e) => setContractValueEur(Number(e.target.value))}
                              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 font-mono-tabular text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="vendor-country" className="text-xs font-medium text-[#cbd5e1]">
                              Country (ISO-2)
                            </label>
                            <input
                              id="vendor-country"
                              type="text"
                              value={country}
                              onChange={(e) => setCountry(e.target.value.toUpperCase())}
                              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 font-mono-tabular text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="vendor-vat" className="text-xs font-medium text-[#cbd5e1]">
                              EU VAT ID (blank for HITL pause)
                            </label>
                            <input
                              id="vendor-vat"
                              type="text"
                              value={vatId}
                              onChange={(e) => setVatId(e.target.value)}
                              placeholder="DE123456789"
                              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 font-mono-tabular text-sm text-[#f8fafc] placeholder:text-[#94a3b8] focus:border-[#4ade80] focus:outline-none"
                            />
                          </div>
                        </div>
                      </>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={busy}
                        className="no-wrap-control cursor-pointer rounded bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#052e16] hover:bg-[#4ade80] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#f8fafc]"
                      >
                        {busy ? "Streaming SSE..." : "Send tasks/sendSubscribe"}
                      </button>

                      {canCancel && (
                        <button
                          type="button"
                          onClick={handleCancelTask}
                          disabled={busy}
                          className="no-wrap-control cursor-pointer rounded border border-[#ef4444]/60 bg-[#ef4444]/15 px-3 py-2 text-xs font-medium text-[#fecaca] hover:bg-[#ef4444]/25 focus-visible:outline-2 focus-visible:outline-[#ef4444]"
                        >
                          Cancel Task
                        </button>
                      )}
                    </div>
                  </form>

                  {routeBreakdown && (
                    <div className="mt-3 rounded border border-[#283548] bg-[#0b101b] p-2.5">
                      <div className="text-xs font-medium text-[#86efac]">
                        BM25 Auto-Route Selected: {routeBreakdown.selectedSkillId}
                      </div>
                      <div className="mt-1 font-mono-tabular text-[11px] text-[#cbd5e1]">
                        score={routeBreakdown.score} · bm25={routeBreakdown.bm25} · tag={routeBreakdown.tagOverlap} · penalty={routeBreakdown.scopePenalty}
                      </div>
                    </div>
                  )}

                  {errorMsg && (
                    <p
                      role="alert"
                      className="mt-3 rounded border border-[#ef4444]/50 bg-[#ef4444]/10 p-2.5 text-xs text-[#fecaca]"
                    >
                      {errorMsg}
                    </p>
                  )}
                </section>

                {taskState === "input-required" && hitlPrompt && (
                  <section
                    aria-label="HITL Input Required Resume"
                    className="rounded-lg border border-[#f59e0b]/60 bg-[#172033] p-4"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-[#fde68a]">
                        HITL Pause: input-required
                      </h2>
                      <span className="no-wrap-control rounded border border-[#f59e0b]/50 bg-[#f59e0b]/15 px-2 py-0.5 font-mono-tabular text-xs text-[#fde68a]">
                        Awaiting Resume
                      </span>
                    </div>
                    <p className="mb-3 text-xs text-[#e2e8f0]">{hitlPrompt}</p>

                    <form onSubmit={handleResumeHitl} className="space-y-3">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="resume-vat" className="text-xs font-medium text-[#cbd5e1]">
                          EU VAT ID
                        </label>
                        <input
                          id="resume-vat"
                          type="text"
                          value={resumeVatId}
                          onChange={(e) => setResumeVatId(e.target.value)}
                          required
                          className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 font-mono-tabular text-sm text-[#f8fafc] focus:border-[#fbbf24] focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="resume-decision" className="text-xs font-medium text-[#cbd5e1]">
                            Approval Decision
                          </label>
                          <select
                            id="resume-decision"
                            value={approvalDecision}
                            onChange={(e) =>
                              setApprovalDecision(e.target.value as "approved" | "rejected")
                            }
                            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 text-sm text-[#f8fafc] focus:border-[#fbbf24] focus:outline-none"
                          >
                            <option value="approved">approved</option>
                            <option value="rejected">rejected</option>
                          </select>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="resume-email" className="text-xs font-medium text-[#cbd5e1]">
                            Approver Email
                          </label>
                          <input
                            id="resume-email"
                            type="email"
                            value={approverEmail}
                            onChange={(e) => setApproverEmail(e.target.value)}
                            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-1.5 text-sm text-[#f8fafc] focus:border-[#fbbf24] focus:outline-none"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={busy}
                        className="no-wrap-control cursor-pointer rounded bg-[#f59e0b] px-4 py-2 text-sm font-semibold text-[#0f172a] hover:bg-[#fbbf24] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#f8fafc]"
                      >
                        {busy ? "Resuming..." : "Resume Task (tasks/send)"}
                      </button>
                    </form>
                  </section>
                )}

                {statusHistory.length > 0 && (
                  <section
                    aria-label="FSM Transition Timeline"
                    className="rounded-lg border border-[#283548] bg-[#111827] p-4"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-[#f8fafc]">
                        FSM State Transitions
                      </h2>
                      {activeTaskId && (
                        <span className="font-mono-tabular text-xs text-[#94a3b8]">
                          {activeTaskId}
                        </span>
                      )}
                    </div>
                    <ol className="space-y-2">
                      {statusHistory.map((st, idx) => {
                        const prevMs =
                          idx > 0 ? new Date(statusHistory[idx - 1].timestamp).getTime() : null;
                        const currMs = new Date(st.timestamp).getTime();
                        const delta = prevMs !== null ? Math.max(0, currMs - prevMs) : null;
                        return (
                          <li
                            key={`${st.state}-${st.timestamp}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#283548] bg-[#0b101b] px-3 py-1.5"
                          >
                            <span className="no-wrap-control font-mono-tabular text-xs font-semibold text-[#f8fafc]">
                              {st.state}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-[#94a3b8]">
                              {st.timestamp.slice(11, 23)}
                              {delta !== null ? ` (+${delta}ms)` : ""}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                )}
              </div>

              <div className="lg:col-span-7">
                <WireInspector
                  frames={frames}
                  artifacts={artifacts}
                  agentCard={initialCard}
                  compactSignature={initialSignature}
                  curlCommand={curlCommand}
                  metrics={metrics}
                  traces={traces}
                  onRefreshTelemetry={() => void refreshTelemetry()}
                />
              </div>
            </div>
          </>
        )}

        {activeTab === "router" && <SkillRouterPanel />}

        {activeTab === "conformance" && (
          <ConformancePanel defaultCardJson={JSON.stringify(initialCard, null, 2)} />
        )}

        {activeTab === "config" && <ConfigGeneratorPanel />}
      </main>
    </div>
  );
}
