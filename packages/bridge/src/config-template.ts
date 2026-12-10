import { generateHmacSecret } from "@a2amesh/auth";
import type { FederationConfig } from "./types.js";

export interface ConfigTemplateInput {
  agentName?: string;
  baseUrl?: string;
  mcpId?: string;
  mcpCommand?: string;
  mcpUrl?: string;
  n8nId?: string;
  n8nWebhookUrl?: string;
  approvalThresholdEur?: number;
  signingAlg?: "HS256" | "EdDSA";
}

export function buildFederationConfigTemplate(input: ConfigTemplateInput): FederationConfig {
  const mcpId = (input.mcpId ?? "compliance").trim() || "compliance";
  const n8nId = (input.n8nId ?? "vendor-onboarding").trim() || "vendor-onboarding";

  const mcpServers: FederationConfig["mcpServers"] = [];
  if (input.mcpUrl && input.mcpUrl.trim()) {
    mcpServers.push({
      id: mcpId,
      name: `${mcpId} HTTP MCP Server`,
      transport: "http",
      url: input.mcpUrl.trim(),
      requiredScopes: ["compliance:read"],
    });
  } else if (input.mcpCommand && input.mcpCommand.trim()) {
    const tokens = input.mcpCommand.trim().split(/\s+/);
    mcpServers.push({
      id: mcpId,
      name: `${mcpId} Stdio MCP Server`,
      transport: "stdio",
      command: tokens[0],
      args: tokens.slice(1),
      requiredScopes: ["compliance:read"],
    });
  } else {
    mcpServers.push({
      id: mcpId,
      name: "Compliance Stdio MCP Server",
      transport: "stdio",
      command: "node",
      args: ["examples/mcp-compliance-server.mjs"],
      requiredScopes: ["compliance:read"],
    });
  }

  const n8nWorkflows: FederationConfig["n8nWorkflows"] = [
    {
      id: n8nId,
      name: "Vendor Onboarding & Contract Approval",
      description:
        "Screens vendor contracts, pauses in input-required above the EUR threshold, and emits a verified artifact.",
      tags: ["vendor", "onboarding", "approval", "n8n", "hitl"],
      approvalThresholdEur: input.approvalThresholdEur ?? 10000,
      requiredScopes: ["vendor:write"],
      ...(input.n8nWebhookUrl?.trim() ? { webhookUrl: input.n8nWebhookUrl.trim() } : {}),
    },
  ];

  return {
    agentName: input.agentName?.trim() || "a2amesh Custom Federation",
    agentDescription:
      "Bridges MCP tool servers and n8n HITL workflows behind a signed A2A JSON-RPC and SSE boundary.",
    baseUrl: input.baseUrl?.trim() || "http://127.0.0.1:8090",
    version: "0.1.0",
    signing: {
      alg: input.signingAlg ?? "HS256",
      secret: generateHmacSecret(),
      keyId: "a2amesh-key-1",
    },
    mcpServers,
    n8nWorkflows,
    remotePeers: [],
  };
}
