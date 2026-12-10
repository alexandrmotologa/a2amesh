"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function ConfigGeneratorPanel() {
  const [agentName, setAgentName] = useState("a2amesh Custom Federation");
  const [mcpMode, setMcpMode] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("node examples/mcp-compliance-server.mjs");
  const [mcpUrl, setMcpUrl] = useState("https://mcp.example.com/sse");
  const [n8nWebhookUrl, setN8nWebhookUrl] = useState("");
  const [approvalThresholdEur, setApprovalThresholdEur] = useState(10000);
  const [signingAlg, setSigningAlg] = useState<"HS256" | "EdDSA">("HS256");

  const [generatedJson, setGeneratedJson] = useState<string>("");
  const [cliCommands, setCliCommands] = useState<{ serve: string; check: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/config-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentName,
          mcpCommand: mcpMode === "stdio" ? mcpCommand : undefined,
          mcpUrl: mcpMode === "http" ? mcpUrl : undefined,
          n8nWebhookUrl: n8nWebhookUrl.trim() || undefined,
          approvalThresholdEur,
          signingAlg,
        }),
      });
      const json = (await res.json()) as {
        config?: unknown;
        cliCommands?: { serve: string; check: string };
      };
      if (json.config) {
        setGeneratedJson(JSON.stringify(json.config, null, 2));
        setCliCommands(json.cliCommands ?? null);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCopy() {
    if (!generatedJson) return;
    try {
      await navigator.clipboard.writeText(generatedJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section
      aria-label="Bridge Configuration Generator"
      className="rounded-lg border border-[#283548] bg-[#111827] p-4"
    >
      <div className="mb-4">
        <h2 className="text-base font-semibold text-[#f8fafc]">
          Bridge Config Generator (a2amesh.config.json)
        </h2>
        <p className="mt-1 text-xs text-[#cbd5e1]">
          Export a ready-to-run configuration for a2amesh serve connecting your MCP server and n8n webhook.
        </p>
      </div>

      <form onSubmit={handleGenerate} className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="cfg-agent-name" className="text-xs font-medium text-[#cbd5e1]">
            Federation Agent Name
          </label>
          <input
            id="cfg-agent-name"
            type="text"
            value={agentName}
            onChange={(e) => setAgentName(e.target.value)}
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="cfg-mcp-mode" className="text-xs font-medium text-[#cbd5e1]">
            MCP Transport Mode
          </label>
          <select
            id="cfg-mcp-mode"
            value={mcpMode}
            onChange={(e) => setMcpMode(e.target.value as "stdio" | "http")}
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
          >
            <option value="stdio">stdio (local subprocess)</option>
            <option value="http">Streamable HTTP</option>
          </select>
        </div>

        {mcpMode === "stdio" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="cfg-mcp-cmd" className="text-xs font-medium text-[#cbd5e1]">
              MCP Stdio Command
            </label>
            <input
              id="cfg-mcp-cmd"
              type="text"
              value={mcpCommand}
              onChange={(e) => setMcpCommand(e.target.value)}
              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 font-mono-tabular text-xs text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
            />
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="cfg-mcp-url" className="text-xs font-medium text-[#cbd5e1]">
              MCP HTTP Endpoint URL
            </label>
            <input
              id="cfg-mcp-url"
              type="url"
              value={mcpUrl}
              onChange={(e) => setMcpUrl(e.target.value)}
              className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 font-mono-tabular text-xs text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
            />
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="cfg-n8n-url" className="text-xs font-medium text-[#cbd5e1]">
            n8n Webhook URL (optional)
          </label>
          <input
            id="cfg-n8n-url"
            type="text"
            value={n8nWebhookUrl}
            onChange={(e) => setN8nWebhookUrl(e.target.value)}
            placeholder="https://n8n.example.com/webhook/a2a"
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 font-mono-tabular text-xs text-[#f8fafc] placeholder:text-[#94a3b8] focus:border-[#4ade80] focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="cfg-threshold" className="text-xs font-medium text-[#cbd5e1]">
            HITL Approval Threshold (EUR)
          </label>
          <input
            id="cfg-threshold"
            type="number"
            value={approvalThresholdEur}
            onChange={(e) => setApprovalThresholdEur(Number(e.target.value))}
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 font-mono-tabular text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="cfg-alg" className="text-xs font-medium text-[#cbd5e1]">
            JWS Signing Algorithm
          </label>
          <select
            id="cfg-alg"
            value={signingAlg}
            onChange={(e) => setSigningAlg(e.target.value as "HS256" | "EdDSA")}
            className="w-full rounded border border-[#64748b] bg-[#0b101b] px-3 py-2 text-sm text-[#f8fafc] focus:border-[#4ade80] focus:outline-none"
          >
            <option value="HS256">HS256 (HMAC-SHA256)</option>
            <option value="EdDSA">EdDSA (Ed25519)</option>
          </select>
        </div>

        <div className="md:col-span-2 flex items-center gap-2 pt-1">
          <button
            type="submit"
            disabled={loading}
            className="no-wrap-control cursor-pointer rounded bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#052e16] hover:bg-[#4ade80] active:scale-[0.98] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#f8fafc]"
          >
            {loading ? "Generating..." : "Generate Config"}
          </button>
        </div>
      </form>

      {generatedJson && (
        <div className="mt-4 space-y-3">
          {cliCommands && (
            <div className="rounded border border-[#283548] bg-[#0b101b] p-3 font-mono-tabular text-xs text-[#86efac]">
              <div>{cliCommands.serve}</div>
              <div className="mt-1 text-[#cbd5e1]">{cliCommands.check}</div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-tabular text-xs font-medium text-[#cbd5e1]">
              a2amesh.config.json
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="no-wrap-control inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#64748b] bg-[#172033] px-2.5 py-1 text-xs text-[#f8fafc] hover:bg-[#1e293b]"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[#22c55e]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[#cbd5e1]" aria-hidden="true" />
              )}
              <span>{copied ? "Copied JSON" : "Copy JSON"}</span>
            </button>
          </div>

          <pre className="max-h-[340px] overflow-auto rounded border border-[#283548] bg-[#0b101b] p-3 font-mono-tabular text-xs text-[#cbd5e1]">
            {generatedJson}
          </pre>
        </div>
      )}
    </section>
  );
}
