"use client";

import { useState } from "react";
import type { AgentCard, Artifact } from "@a2amesh/protocol";
import { Check, Copy } from "lucide-react";

export interface WireFrameEntry {
  id: string;
  direction: "outbound" | "inbound" | "sse";
  label: string;
  timestamp: string;
  payload: unknown;
}

interface WireInspectorProps {
  frames: WireFrameEntry[];
  artifacts: Artifact[];
  agentCard: AgentCard;
  compactSignature: string;
  curlCommand: string;
}

export function WireInspector({
  frames,
  artifacts,
  agentCard,
  compactSignature,
  curlCommand,
}: WireInspectorProps) {
  const [tab, setTab] = useState<"wire" | "artifacts" | "card">("wire");
  const [copied, setCopied] = useState(false);

  async function handleCopyCurl() {
    try {
      await navigator.clipboard.writeText(curlCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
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
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`no-wrap-control cursor-pointer rounded px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#22c55e] ${
                tab === item.id
                  ? "bg-[#1e293b] text-[#f8fafc] border border-[#3b4c66]"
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
          className="no-wrap-control inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#3b4c66] bg-[#172033] px-2.5 py-1.5 text-xs font-medium text-[#f8fafc] hover:bg-[#1e293b] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#22c55e]"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-[#22c55e]" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5 text-[#cbd5e1]" aria-hidden="true" />
          )}
          <span>{copied ? "Copied cURL" : "Copy cURL"}</span>
        </button>
      </div>

      <div className="max-h-[520px] overflow-y-auto p-4">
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
                              : "border-[#3b4c66] bg-[#172033] text-[#e2e8f0]"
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
              {JSON.stringify(agentCard, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
