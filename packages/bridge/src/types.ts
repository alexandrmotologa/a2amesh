import type { AgentSkill } from "@a2amesh/protocol";
import type { JwsAlgorithm } from "@a2amesh/auth";

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpCallResult {
  content: Array<{
    type: string;
    text?: string;
    data?: unknown;
    mimeType?: string;
  }>;
  isError?: boolean;
}

export interface McpTransport {
  readonly id: string;
  initialize(): Promise<void>;
  listTools(): Promise<McpToolDefinition[]>;
  callTool(name: string, args: Record<string, unknown>, traceParent?: string): Promise<McpCallResult>;
  close?(): Promise<void>;
}

export interface McpServerTargetConfig {
  id: string;
  name: string;
  description?: string;
  transport: "stdio" | "http" | "in-process";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  requiredScopes?: string[];
}

export interface N8nWorkflowTargetConfig {
  id: string;
  name: string;
  description: string;
  tags?: string[];
  webhookUrl?: string;
  resumeWebhookUrl?: string;
  approvalThresholdEur?: number;
  requiredScopes?: string[];
  webhookSecret?: string;
}

export interface RemoteA2APeerConfig {
  id: string;
  url: string;
  requiredScopes?: string[];
  jwsPublicKeyPem?: string;
  jwsSecret?: string;
  timeoutMs?: number;
}

export interface FederationSigningConfig {
  alg: JwsAlgorithm;
  secret?: string;
  privateKeyPem?: string;
  publicKeyPem?: string;
  keyId?: string;
}

export interface FederationConfig {
  agentName: string;
  agentDescription: string;
  baseUrl: string;
  version: string;
  provider?: {
    organization: string;
    url?: string;
  };
  requireCapabilityToken?: boolean;
  signing?: FederationSigningConfig;
  mcpServers?: McpServerTargetConfig[];
  n8nWorkflows?: N8nWorkflowTargetConfig[];
  remotePeers?: RemoteA2APeerConfig[];
  extraSkills?: AgentSkill[];
}

export interface TraceHop {
  target: "orchestrator" | "mcp" | "n8n" | "a2a-peer";
  skillId: string;
  durationMs: number;
  status: string;
}

export interface TraceRecord {
  traceId: string;
  traceparent: string;
  taskId: string;
  skillId: string;
  targetType: "mcp" | "n8n" | "a2a-peer" | "orchestrator";
  startedAt: string;
  durationMs: number;
  state: string;
  hops?: TraceHop[];
  summary: Record<string, unknown>;
}
