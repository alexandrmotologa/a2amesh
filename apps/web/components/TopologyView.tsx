"use client";

import type { TaskState } from "@a2amesh/protocol";
import { Network, Server, Workflow } from "lucide-react";

interface TopologyViewProps {
  taskState: TaskState | "idle";
  activeTarget: "orchestrator" | "mcp" | "n8n";
  activeSkillId: string;
}

function getNodeStatusText(
  node: "orchestrator" | "mcp" | "n8n",
  activeTarget: "orchestrator" | "mcp" | "n8n",
  taskState: TaskState | "idle"
): string {
  if (taskState === "idle") return "Ready";
  if (node === "orchestrator") {
    if (taskState === "working") return "Routing";
    if (taskState === "input-required") return "Awaiting HITL";
    return taskState;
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
      return "border-[#283548] bg-[#172033] text-[#cbd5e1]";
  }
}

export function TopologyView({
  taskState,
  activeTarget,
  activeSkillId,
}: TopologyViewProps) {
  const nodes: Array<{
    key: "orchestrator" | "mcp" | "n8n";
    title: string;
    subtitle: string;
    protocol: string;
    icon: typeof Network;
  }> = [
    {
      key: "orchestrator",
      title: "A2A Federation Hub",
      subtitle: "JSON-RPC 2.0 + SSE Router",
      protocol: "/api/a2a",
      icon: Network,
    },
    {
      key: "mcp",
      title: "Compliance MCP Server",
      subtitle: "VAT, Sanctions & Clause Tools",
      protocol: "MCP tools/call",
      icon: Server,
    },
    {
      key: "n8n",
      title: "n8n Vendor Workflow",
      subtitle: "Approval Gate (>= 10,000 EUR)",
      protocol: "HITL Webhook",
      icon: Workflow,
    },
  ];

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

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {nodes.map((node) => {
          const Icon = node.icon;
          const status = getNodeStatusText(node.key, activeTarget, taskState);
          const isHighlighted =
            taskState !== "idle" &&
            (node.key === activeTarget || node.key === "orchestrator");

          return (
            <div
              key={node.key}
              className={`rounded-md border p-3 transition-colors ${
                isHighlighted
                  ? "border-[#3b4c66] bg-[#172033]"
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
        })}
      </div>
    </section>
  );
}
