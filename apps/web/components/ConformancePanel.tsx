"use client";

import { useEffect, useState } from "react";
import type { ConformanceReport } from "@a2amesh/conformance";

export function ConformancePanel({ defaultCardJson }: { defaultCardJson: string }) {
  const [mode, setMode] = useState<"url" | "card">("url");
  const [targetUrl, setTargetUrl] = useState("https://a2amesh.vercel.app");
  const [cardJson, setCardJson] = useState(defaultCardJson);
  const [hitlProbe, setHitlProbe] = useState(true);
  const [strict, setStrict] = useState(false);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ConformanceReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setTargetUrl(window.location.origin);
    }
  }, []);

  async function runAudit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const payload =
        mode === "url"
          ? { mode: "url", url: targetUrl, strict, hitlProbe }
          : { mode: "card", cardJson, strict };

      const res = await fetch("/api/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as ConformanceReport & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Conformance audit failed");
        return;
      }
      setReport(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-label="A2A Conformance Auditor"
      className="rounded-lg border border-[#283548] bg-[#111827] p-4"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#f8fafc]">
            A2A Conformance & AgentCard Auditor
          </h2>
          <p className="mt-1 text-xs text-[#cbd5e1]">
            Verifies discovery schemas, JWS signatures, JSON-RPC 2.0 error codes, SSE framing, and HITL resumption.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMode("url")}
            className={`no-wrap-control cursor-pointer rounded px-2.5 py-1.5 text-xs font-medium ${
              mode === "url"
                ? "bg-[#1e293b] text-[#f8fafc] border border-[#3b4c66]"
                : "text-[#cbd5e1] border border-[#283548]"
            }`}
          >
            Audit Live URL
          </button>
          <button
            type="button"
            onClick={() => setMode("card")}
            className={`no-wrap-control cursor-pointer rounded px-2.5 py-1.5 text-xs font-medium ${
              mode === "card"
                ? "bg-[#1e293b] text-[#f8fafc] border border-[#3b4c66]"
                : "text-[#cbd5e1] border border-[#283548]"
            }`}
          >
            Validate agent.json
          </button>
        </div>
      </div>

      <form onSubmit={runAudit} className="space-y-3">
        {mode === "url" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-url" className="text-xs font-medium text-[#cbd5e1]">
              Target A2A Base URL
            </label>
            <input
              id="audit-url"
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 font-mono-tabular text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
              required
            />
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-card-json" className="text-xs font-medium text-[#cbd5e1]">
              AgentCard JSON Payload
            </label>
            <textarea
              id="audit-card-json"
              rows={8}
              value={cardJson}
              onChange={(e) => setCardJson(e.target.value)}
              className="w-full rounded border border-[#64748b] bg-[#0b101b] p-3 font-mono-tabular text-xs text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#cbd5e1]">
              <input
                type="checkbox"
                checked={strict}
                onChange={(e) => setStrict(e.target.checked)}
                className="h-4 w-4 accent-[#22c55e]"
              />
              <span>Require JWS signature (strict)</span>
            </label>

            {mode === "url" && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#cbd5e1]">
                <input
                  type="checkbox"
                  checked={hitlProbe}
                  onChange={(e) => setHitlProbe(e.target.checked)}
                  className="h-4 w-4 accent-[#22c55e]"
                />
                <span>Probe HITL input-required round-trip</span>
              </label>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="no-wrap-control cursor-pointer rounded bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#052e16] hover:bg-[#4ade80] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#f8fafc]"
          >
            {loading ? "Auditing..." : "Run Conformance Audit"}
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="mt-3 rounded border border-[#ef4444]/40 bg-[#ef4444]/10 p-3 text-xs text-[#fecaca]">
          {error}
        </p>
      )}

      {report && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#283548] bg-[#0b101b] px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular text-lg font-bold text-[#f8fafc]">
                {report.score}/100
              </span>
              <span className="font-mono-tabular text-xs text-[#cbd5e1]">
                {report.passed} PASS · {report.warned} WARN · {report.failed} FAIL
              </span>
            </div>
            <span className="font-mono-tabular text-xs text-[#94a3b8]">
              {report.durationMs}ms
            </span>
          </div>

          <div className="divide-y divide-[#283548] rounded border border-[#283548]">
            {report.checks.map((check) => (
              <div
                key={check.id}
                className="flex flex-wrap items-start justify-between gap-2 bg-[#0d1320] px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`no-wrap-control rounded border px-1.5 py-0.5 font-mono-tabular text-[11px] ${
                        check.status === "PASS"
                          ? "border-[#22c55e]/50 bg-[#22c55e]/15 text-[#86efac]"
                          : check.status === "WARN"
                            ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fde68a]"
                            : "border-[#ef4444]/50 bg-[#ef4444]/15 text-[#fecaca]"
                      }`}
                    >
                      {check.status}
                    </span>
                    <span className="text-xs font-medium text-[#f8fafc]">
                      {check.name}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#cbd5e1]">{check.message}</p>
                </div>
                <span className="font-mono-tabular text-xs text-[#94a3b8]">
                  {check.durationMs}ms
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
