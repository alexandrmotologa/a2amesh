"use client";

import type { TraceHop } from "@a2amesh/bridge";
import type { TaskState } from "@a2amesh/protocol";
import { Network, Server, Workflow } from "lucide-react";

interface TopologyViewProps {
  taskState: TaskState | "idle";
  activeTarget: "orchestrator" | "mcp" | "n8n";
  activeSkillId: string;
  hops: TraceHop[];
}

function getNodeStatusText(
  node: "orchestrator" | "mcp" | "n8n",
  activeTarget: "orchestrator" | "mcp" | "n8n",
  taskState: TaskState | "idle",
  hops: TraceHop[]
): string {
  if (taskState === "idle") return "Ready";
  if (node === "orchestrator") {
    if (taskState === "working") return "Routing";
    if (taskState === "input-required") return "Awaiting HITL";
    return taskState;
  }

  const nodeHops = hops.filter((h) => h.target === node);
  if (nodeHops.length > 0) {
    return nodeHops[nodeHops.length - 1].status;
  }
  if (node === activeTarget) {
    return taskState;
  }
  return "Standby";
}

function getBadgeStyle(status: string): string {
  switch (status) {
    case "completed":
      return "border-[#22c55e]/50 bg-[#22c55e]/15 text-[#86efac]";
    case "input-required":
    case "Awaiting HITL":
      return "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fde68a]";
    case "working":
    case "Routing":
      return "border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#bae6fd]";
    case "failed":
    case "canceled":
      return "border-[#ef4444]/50 bg-[#ef4444]/15 text-[#fecaca]";
    default:
      return "border-[#475569] bg-[#172033] text-[#cbd5e1]";
  }
}

function EdgeConnector({
  label,
  latencyMs,
  active,
}: {
  label: string;
  latencyMs: number | null;
  active: boolean;
}) {
  return (
    <div className="hidden lg:flex flex-col items-center justify-center px-1">
      <span className="font-mono-tabular text-[11px] text-[#cbd5e1] whitespace-nowrap">
        {label}
      </span>
      <svg
        width="64"
        height="18"
        viewBox="0 0 64 18"
        fill="none"
        aria-hidden="true"
        className="my-0.5"
      >
        <line
          x1="2"
          y1="9"
          x2="56"
          y2="9"
          stroke={active ? "#22c55e" : "#475569"}
          strokeWidth="1.5"
          strokeDasharray={active ? "none" : "4 3"}
        />
        <polygon
          points="56,5 63,9 56,13"
          fill={active ? "#22c55e" : "#475569"}
        />
      </svg>
      <span className="font-mono-tabular text-[11px] text-[#94a3b8] whitespace-nowrap">
        {latencyMs !== null ? `${latencyMs}ms` : "idle"}
      </span>
    </div>
  );
}

export function TopologyView({
  taskState,
  activeTarget,
  activeSkillId,
  hops,
}: TopologyViewProps) {
  const mcpHops = hops.filter((h) => h.target === "mcp");
  const n8nHops = hops.filter((h) => h.target === "n8n");
  const mcpLatency = mcpHops.length
    ? mcpHops.reduce((acc, h) => acc + h.durationMs, 0)
    : null;
  const n8nLatency = n8nHops.length
    ? n8nHops.reduce((acc, h) => acc + h.durationMs, 0)
    : null;

  const renderNode = (node: {
    key: "orchestrator" | "mcp" | "n8n";
    title: string;
    subtitle: string;
    protocol: string;
    icon: typeof Network;
  }) => {
    const Icon = node.icon;
    const status = getNodeStatusText(node.key, activeTarget, taskState, hops);
    const hasHop = hops.some((h) => h.target === node.key);
    const isHighlighted =
      taskState !== "idle" &&
      (node.key === "orchestrator" || node.key === activeTarget || hasHop);

    return (
      <div
        key={node.key}
        className={`rounded-md border p-3 transition-colors ${
          isHighlighted
            ? "border-[#64748b] bg-[#172033]"
            : "border-[#283548] bg-[#0d1320]"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Icon
              className="h-4 w-4 shrink-0 text-[#22c55e]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="text-sm font-medium text-[#f8fafc] truncate">
              {node.title}
            </span>
          </div>
          <span
            className={`no-wrap-control rounded border px-2 py-0.5 font-mono-tabular text-xs ${getBadgeStyle(status)}`}
          >
            {status}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-[#cbd5e1]">{node.subtitle}</p>
        <p className="mt-2 font-mono-tabular text-xs text-[#94a3b8]">
          {node.protocol}
        </p>
      </div>
    );
  };

  return (
    <section
      aria-label="Federated agent topology"
      className="rounded-lg border border-[#283548] bg-[#111827] p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#f8fafc]">
          Federated Mesh Topology
        </h2>
        <span className="font-mono-tabular text-xs text-[#cbd5e1] break-all">
          Active skill: {activeSkillId}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:items-center">
        {renderNode({
          key: "mcp",
          title: "Compliance MCP Server",
          subtitle: "VAT, Sanctions & Clause Tools",
          protocol: "MCP tools/call",
          icon: Server,
        })}

        <EdgeConnector
          label="MCP Bridge"
          latencyMs={mcpLatency}
          active={mcpHops.length > 0 || activeTarget === "mcp"}
        />

        {renderNode({
          key: "orchestrator",
          title: "A2A Federation Hub",
          subtitle: "JSON-RPC 2.0 + SSE + BM25",
          protocol: "/api/a2a",
          icon: Network,
        })}

        <EdgeConnector
          label="n8n HITL"
          latencyMs={n8nLatency}
          active={n8nHops.length > 0 || activeTarget === "n8n"}
        />

        {renderNode({
          key: "n8n",
          title: "n8n Vendor Workflow",
          subtitle: "Approval Gate (>= 10,000 EUR)",
          protocol: "HITL Webhook",
          icon: Workflow,
        })}
      </div>

      {hops.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#283548] pt-3">
          <span className="text-xs font-medium text-[#cbd5e1]">Executed hops:</span>
          {hops.map((hop, idx) => (
            <span
              key={`${hop.skillId}-${idx}`}
              className="no-wrap-control rounded border border-[#475569] bg-[#0b101b] px-2 py-0.5 font-mono-tabular text-[11px] text-[#e2e8f0]"
            >
              {hop.skillId} ({hop.durationMs}ms)
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
