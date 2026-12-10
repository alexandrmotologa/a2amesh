"use client";

import { useState } from "react";
import type { GatewayMetrics, TraceRecord } from "@a2amesh/bridge";
import type { AgentCard, Artifact } from "@a2amesh/protocol";
import { Check, Copy, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";

export interface WireFrameEntry {
  id: string;
  direction: "outbound" | "inbound" | "sse";
  label: string;
  timestamp: string;
  payload: unknown;
}

interface VerifyCardResult {
  valid: boolean;
  alg?: string;
  keyId?: string;
  reason?: string;
  canonicalSha256?: string;
}

interface WireInspectorProps {
  frames: WireFrameEntry[];
  artifacts: Artifact[];
  agentCard: AgentCard;
  compactSignature: string;
  curlCommand: string;
  metrics: GatewayMetrics | null;
  traces: TraceRecord[];
  onRefreshTelemetry: () => void;
}

export function WireInspector({
  frames,
  artifacts,
  agentCard,
  compactSignature,
  curlCommand,
  metrics,
  traces,
  onRefreshTelemetry,
}: WireInspectorProps) {
  const [tab, setTab] = useState<"wire" | "artifacts" | "card" | "traces">("wire");
  const [copied, setCopied] = useState(false);
  const [tampered, setTampered] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyCardResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  const displayedCard: AgentCard = tampered
    ? { ...agentCard, version: "9.9.9-tampered" }
    : agentCard;

  async function handleCopyCurl() {
    try {
      await navigator.clipboard.writeText(curlCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  async function runVerify(cardToCheck: AgentCard) {
    setVerifying(true);
    try {
      const res = await fetch("/api/verify-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          card: cardToCheck,
          compactJws: compactSignature || undefined,
        }),
      });
      const json = (await res.json()) as VerifyCardResult;
      setVerifyResult(json);
    } catch {
      setVerifyResult({ valid: false, reason: "Failed to reach /api/verify-card" });
    } finally {
      setVerifying(false);
    }
  }

  async function handleToggleTamper() {
    const nextTampered = !tampered;
    setTampered(nextTampered);
    const nextCard = nextTampered
      ? { ...agentCard, version: "9.9.9-tampered" }
      : agentCard;
    await runVerify(nextCard);
  }

  return (
    <section
      aria-label="Protocol wire inspector"
      className="flex flex-col rounded-lg border border-[#283548] bg-[#111827]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#283548] px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Inspector tabs">
          {(
            [
              { id: "wire", label: `Wire Frames (${frames.length})` },
              { id: "artifacts", label: `Artifacts (${artifacts.length})` },
              { id: "card", label: "AgentCard JWS" },
              { id: "traces", label: `Traces & Metrics (${traces.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                setTab(item.id);
                if (item.id === "traces") onRefreshTelemetry();
              }}
              className={`no-wrap-control cursor-pointer rounded px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#22c55e] ${
                tab === item.id
                  ? "bg-[#1e293b] text-[#f8fafc] border border-[#64748b]"
                  : "text-[#cbd5e1] hover:bg-[#172033] border border-transparent"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleCopyCurl}
          className="no-wrap-control inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#64748b] bg-[#172033] px-2.5 py-1.5 text-xs font-medium text-[#f8fafc] hover:bg-[#1e293b] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#22c55e]"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-[#22c55e]" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5 text-[#cbd5e1]" aria-hidden="true" />
          )}
          <span>{copied ? "Copied cURL" : "Copy cURL"}</span>
        </button>
      </div>

      <div className="max-h-[560px] overflow-y-auto p-4">
        {tab === "wire" && (
          <div className="space-y-3">
            {frames.length === 0 ? (
              <p className="text-xs text-[#94a3b8]">
                Dispatch a task to inspect live JSON-RPC 2.0 requests and SSE frames.
              </p>
            ) : (
              frames.map((frame) => (
                <div
                  key={frame.id}
                  className="rounded border border-[#283548] bg-[#0b101b] p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`no-wrap-control rounded border px-1.5 py-0.5 font-mono-tabular text-[11px] uppercase ${
                          frame.direction === "outbound"
                            ? "border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#bae6fd]"
                            : frame.direction === "sse"
                              ? "border-[#22c55e]/40 bg-[#22c55e]/10 text-[#86efac]"
                              : "border-[#475569] bg-[#172033] text-[#e2e8f0]"
                        }`}
                      >
                        {frame.direction}
                      </span>
                      <span className="text-xs font-medium text-[#f8fafc]">
                        {frame.label}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-[#94a3b8]">
                      {frame.timestamp}
                    </span>
                  </div>
                  <pre className="overflow-x-auto font-mono-tabular text-xs leading-relaxed text-[#cbd5e1]">
                    {JSON.stringify(frame.payload, null, 2)}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "artifacts" && (
          <div className="space-y-3">
            {artifacts.length === 0 ? (
              <p className="text-xs text-[#94a3b8]">
                Completed MCP and n8n tasks emit typed A2A Artifacts here.
              </p>
            ) : (
              artifacts.map((artifact, idx) => (
                <div
                  key={`${artifact.name ?? "artifact"}-${idx}`}
                  className="rounded border border-[#283548] bg-[#0b101b] p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular text-xs font-semibold text-[#86efac]">
                      {artifact.name ?? `artifact-${idx}`}
                    </span>
                    <span className="text-xs text-[#94a3b8]">
                      {artifact.description ?? "A2A DataPart Artifact"}
                    </span>
                  </div>
                  <pre className="overflow-x-auto font-mono-tabular text-xs leading-relaxed text-[#e2e8f0]">
                    {JSON.stringify(artifact, null, 2)}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "card" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={verifying}
                onClick={() => runVerify(displayedCard)}
                className="no-wrap-control inline-flex cursor-pointer items-center gap-1.5 rounded bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-[#052e16] hover:bg-[#4ade80] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#f8fafc]"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{verifying ? "Verifying..." : "Verify JWS Signature"}</span>
              </button>

              <button
                type="button"
                disabled={verifying}
                onClick={handleToggleTamper}
                className="no-wrap-control inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#64748b] bg-[#172033] px-3 py-1.5 text-xs font-medium text-[#f8fafc] hover:bg-[#1e293b] focus-visible:outline-2 focus-visible:outline-[#22c55e]"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-[#fde68a]" aria-hidden="true" />
                <span>{tampered ? "Restore Valid Card" : "Simulate Tampering"}</span>
              </button>
            </div>

            {verifyResult && (
              <div
                role="status"
                className={`rounded border p-3 ${
                  verifyResult.valid
                    ? "border-[#22c55e]/50 bg-[#22c55e]/10"
                    : "border-[#ef4444]/60 bg-[#ef4444]/10"
                }`}
              >
                <p
                  className={`text-xs font-semibold ${
                    verifyResult.valid ? "text-[#86efac]" : "text-[#fecaca]"
                  }`}
                >
                  {verifyResult.valid
                    ? `JWS Signature Verified (${verifyResult.alg ?? "HS256"}, kid=${verifyResult.keyId ?? "default"})`
                    : `Verification Failed: ${verifyResult.reason ?? "Signature mismatch"}`}
                </p>
                {verifyResult.canonicalSha256 && (
                  <p className="mt-1 break-all font-mono-tabular text-[11px] text-[#cbd5e1]">
                    Canonical SHA-256: {verifyResult.canonicalSha256}
                  </p>
                )}
              </div>
            )}

            {compactSignature && (
              <div className="rounded border border-[#22c55e]/30 bg-[#22c55e]/10 p-3">
                <p className="text-xs font-medium text-[#86efac]">
                  X-A2A-Signature (JWS)
                </p>
                <p className="mt-1 break-all font-mono-tabular text-xs text-[#cbd5e1]">
                  {compactSignature}
                </p>
              </div>
            )}
            <pre className="overflow-x-auto rounded border border-[#283548] bg-[#0b101b] p-3 font-mono-tabular text-xs leading-relaxed text-[#cbd5e1]">
              {JSON.stringify(displayedCard, null, 2)}
            </pre>
          </div>
        )}

        {tab === "traces" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#f8fafc]">
                Gateway Metrics & Redacted W3C Traces
              </h3>
              <button
                type="button"
                onClick={onRefreshTelemetry}
                className="no-wrap-control inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#64748b] bg-[#172033] px-2.5 py-1 text-xs text-[#f8fafc] hover:bg-[#1e293b]"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {metrics && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { label: "Requests", value: metrics.requestsTotal },
                  { label: "Completed", value: metrics.tasksCompleted },
                  { label: "Input Required", value: metrics.tasksInputRequired },
                  { label: "Failed", value: metrics.tasksFailed },
                  { label: "Canceled", value: metrics.tasksCanceled },
                  { label: "Blocked Transitions", value: metrics.invalidTransitionsBlocked },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded border border-[#283548] bg-[#0b101b] px-3 py-2"
                  >
                    <div className="text-[11px] text-[#94a3b8]">{stat.label}</div>
                    <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-[#f8fafc]">
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {traces.length === 0 ? (
              <p className="text-xs text-[#94a3b8]">
                No trace records captured yet on this server instance.
              </p>
            ) : (
              <div className="space-y-2">
                {traces.map((tr) => (
                  <div
                    key={`${tr.traceId}-${tr.taskId}-${tr.startedAt}`}
                    className="rounded border border-[#283548] bg-[#0b101b] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-tabular text-xs font-medium text-[#f8fafc]">
                        {tr.taskId} · {tr.skillId}
                      </span>
                      <span className="font-mono-tabular text-xs text-[#86efac]">
                        {tr.state} ({tr.durationMs}ms)
                      </span>
                    </div>
                    <p className="mt-1 break-all font-mono-tabular text-[11px] text-[#94a3b8]">
                      traceparent: {tr.traceparent}
                    </p>
                    <pre className="mt-2 overflow-x-auto font-mono-tabular text-[11px] text-[#cbd5e1]">
                      {JSON.stringify(tr.summary, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
