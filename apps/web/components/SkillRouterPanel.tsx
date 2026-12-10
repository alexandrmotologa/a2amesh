"use client";

import { useState } from "react";
import type { RankedSkill } from "@a2amesh/protocol";

export function SkillRouterPanel() {
  const [query, setQuery] = useState(
    "onboard vendor contract above 10000 EUR and validate EU VAT"
  );
  const [scopePreset, setScopePreset] = useState<string>("all");
  const [rankings, setRankings] = useState<RankedSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runRouting(e?: React.FormEvent) {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const callerScopes =
        scopePreset === "all"
          ? undefined
          : scopePreset === "none"
            ? []
            : [scopePreset];

      const res = await fetch("/api/route-score", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, callerScopes }),
      });
      const json = (await res.json()) as {
        rankings?: RankedSkill[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to compute route scores");
        return;
      }
      setRankings(json.rankings ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-label="BM25 Skill Router"
      className="rounded-lg border border-[#283548] bg-[#111827] p-4"
    >
      <div className="mb-4">
        <h2 className="text-base font-semibold text-[#f8fafc]">
          Skill Routing Scorer
        </h2>
        <p className="mt-1 text-xs text-[#cbd5e1]">
          Evaluates RouteScore = BM25(q, Desc) + 1.5 * TagOverlap(q, Tags) - 5.0 * ScopeMissing against live discovered MCP and n8n skills.
        </p>
      </div>

      <form onSubmit={runRouting} className="grid grid-cols-1 gap-3 md:grid-cols-12">
        <div className="md:col-span-7 flex flex-col gap-1.5">
          <label htmlFor="router-query" className="text-xs font-medium text-[#cbd5e1]">
            Task Intent Query
          </label>
          <input
            id="router-query"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
            placeholder="Describe a compliance or onboarding task"
          />
        </div>

        <div className="md:col-span-3 flex flex-col gap-1.5">
          <label htmlFor="router-scopes" className="text-xs font-medium text-[#cbd5e1]">
            Caller Scope Token
          </label>
          <select
            id="router-scopes"
            value={scopePreset}
            onChange={(e) => setScopePreset(e.target.value)}
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
          >
            <option value="all">Unrestricted (*)</option>
            <option value="compliance:read">compliance:read</option>
            <option value="none">No scopes (test penalty)</option>
          </select>
        </div>

        <div className="md:col-span-2 flex items-end">
          <button
            type="submit"
            disabled={loading}
            className="no-wrap-control w-full cursor-pointer rounded bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#052e16] hover:bg-[#4ade80] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#f8fafc]"
          >
            {loading ? "Scoring..." : "Score Skills"}
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="mt-3 text-xs text-[#fecaca]">
          {error}
        </p>
      )}

      {rankings.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded border border-[#283548]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[#0b101b] text-[#cbd5e1]">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Skill ID</th>
                <th className="px-3 py-2.5 font-semibold">Total</th>
                <th className="px-3 py-2.5 font-semibold">BM25</th>
                <th className="px-3 py-2.5 font-semibold">Tag Overlap</th>
                <th className="px-3 py-2.5 font-semibold">Scope Penalty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#283548] bg-[#111827]">
              {rankings.map((item, idx) => (
                <tr key={item.skill.id} className={idx === 0 ? "bg-[#172033]" : ""}>
                  <td className="px-3 py-2.5 font-mono-tabular text-[#f8fafc]">
                    {item.skill.id}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular font-semibold text-[#86efac]">
                    {item.score.toFixed(4)}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[#cbd5e1]">
                    {item.bm25.toFixed(4)}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[#cbd5e1]">
                    {item.tagOverlap.toFixed(4)}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[#cbd5e1]">
                    {item.scopePenalty.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
