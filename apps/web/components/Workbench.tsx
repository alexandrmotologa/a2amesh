"use client";

import { useEffect, useState } from "react";
import type {
  AgentCard,
  Artifact,
  Task,
  TaskArtifactUpdateEvent,
  TaskState,
  TaskStatusUpdateEvent,
} from "@a2amesh/protocol";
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
  {
    id: "mcp-sanctions",
    label: "Sanctions Screen (MCP)",
    skillId: "mcp:compliance:check_vendor_sanctions",
    vendorName: "Nordic Cloud GmbH",
    country: "DE",
    contractValueEur: 5000,
    vatId: "DE123456789",
  },
] as const;

export function Workbench({ initialCard, initialSignature }: WorkbenchProps) {
  const [activeTab, setActiveTab] = useState<"lab" | "router" | "conformance">("lab");
  const [origin, setOrigin] = useState("https://a2amesh.vercel.app");

  // Task dispatcher state
  const [skillId, setSkillId] = useState<string>("n8n:vendor-onboarding");
  const [vendorName, setVendorName] = useState("Nordic Cloud GmbH");
  const [country, setCountry] = useState("DE");
  const [contractValueEur, setContractValueEur] = useState(24500);
  const [vatId, setVatId] = useState("");
  const [taskState, setTaskState] = useState<TaskState | "idle">("idle");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string>("sess-workbench-1");
  const [resumeToken, setResumeToken] = useState<string | null>(null);
  const [hitlPrompt, setHitlPrompt] = useState<string | null>(null);
  const [resumeVatId, setResumeVatId] = useState("DE123456789");
  const [approvalDecision, setApprovalDecision] = useState<"approved" | "rejected">("approved");
  const [approverEmail, setApproverEmail] = useState("compliance@nordiccloud.example");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [frames, setFrames] = useState<WireFrameEntry[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
  }, []);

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
    setSkillId(preset.skillId);
    setVendorName(preset.vendorName);
    setCountry(preset.country);
    setContractValueEur(preset.contractValueEur);
    setVatId(preset.vatId);
  }

  async function dispatchTask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setArtifacts([]);
    setHitlPrompt(null);
    setResumeToken(null);

    const newTaskId = `task-${Date.now().toString(36)}`;
    const sessionId = activeSessionId;
    setActiveTaskId(newTaskId);

    const rpcRequest = {
      jsonrpc: "2.0",
      id: `rpc-${Date.now()}`,
      method: "tasks/sendSubscribe",
      params: {
        id: newTaskId,
        sessionId,
        message: {
          role: "user",
          parts: [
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
    };

    appendFrame("outbound", "POST /api/a2a (tasks/sendSubscribe)", rpcRequest);

    try {
      const response = await fetch("/api/a2a", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(rpcRequest),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Gateway returned HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let pausedInHitl = false;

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
              pausedInHitl = true;
              const promptText = stEv.status.message?.parts.find(
                (p): p is { type: "text"; text: string } => p.type === "text"
              )?.text;
              setHitlPrompt(promptText ?? "Additional input required to continue workflow.");
            }
          }
        }
      }

      if (pausedInHitl) {
        const getReq = {
          jsonrpc: "2.0",
          id: `rpc-get-${Date.now()}`,
          method: "tasks/get",
          params: { id: newTaskId },
        };
        const getRes = await fetch("/api/a2a", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(getReq),
        });
        const getJson = (await getRes.json()) as { result?: Task };
        if (typeof getJson.result?.metadata?.a2a_resume_token === "string") {
          setResumeToken(getJson.result.metadata.a2a_resume_token);
        }
      }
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
      const res = await fetch("/api/a2a", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
        setHitlPrompt(null);
      } else if (json.error) {
        setErrorMsg(json.error.message);
      }
    } finally {
      setBusy(false);
    }
  }

  const curlCommand = `curl -sS -X POST ${origin}/api/a2a \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    jsonrpc: "2.0",
    id: "curl-1",
    method: "tasks/send",
    params: {
      id: activeTaskId ?? "task-curl-101",
      sessionId: activeSessionId,
      message: {
        role: "user",
        parts: [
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
      <header className="border-b border-[#283548] bg-[#0b101b]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-base font-bold tracking-tight text-[#f8fafc]">
              a2amesh
            </h1>
            <span className="no-wrap-control rounded border border-[#283548] bg-[#111827] px-2 py-0.5 font-mono-tabular text-xs text-[#cbd5e1]">
              {initialCard.skills.length} skills
            </span>
            <a
              href="/.well-known/agent.json"
              target="_blank"
              rel="noreferrer"
              className="no-wrap-control rounded border border-[#283548] bg-[#111827] px-2.5 py-1 font-mono-tabular text-xs text-[#86efac] hover:border-[#22c55e]/60 focus-visible:outline-2 focus-visible:outline-[#22c55e]"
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
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`no-wrap-control cursor-pointer rounded px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#22c55e] ${
                  activeTab === item.id
                    ? "bg-[#1e293b] text-[#f8fafc] border border-[#3b4c66]"
                    : "text-[#cbd5e1] hover:bg-[#172033] border border-transparent"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] space-y-4 px-4 py-5">
        {activeTab === "lab" && (
          <>
            <TopologyView
              taskState={taskState}
              activeTarget={activeTarget}
              activeSkillId={skillId}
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
                    {activeTaskId && (
                      <span className="font-mono-tabular text-xs text-[#94a3b8]">
                        {activeTaskId}
                      </span>
                    )}
                  </div>

                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.id)}
                        className="no-wrap-control cursor-pointer rounded border border-[#283548] bg-[#0b101b] px-2.5 py-1 text-xs text-[#cbd5e1] hover:border-[#3b4c66] hover:text-[#f8fafc] focus-visible:outline-2 focus-visible:outline-[#22c55e]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <form onSubmit={dispatchTask} className="space-y-3">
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
                          EU VAT ID (leave blank for HITL pause)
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
              </div>

              <div className="lg:col-span-7">
                <WireInspector
                  frames={frames}
                  artifacts={artifacts}
                  agentCard={initialCard}
                  compactSignature={initialSignature}
                  curlCommand={curlCommand}
                />
              </div>
            </div>
          </>
        )}

        {activeTab === "router" && <SkillRouterPanel />}

        {activeTab === "conformance" && (
          <ConformancePanel defaultCardJson={JSON.stringify(initialCard, null, 2)} />
        )}
      </main>
    </div>
  );
}
