import { FederationHub, type FederationConfig } from "@a2amesh/bridge";
import { InMemoryTaskStore } from "@a2amesh/protocol";

const globalKey = Symbol.for("a2amesh.vercel.hub");

interface GlobalWithHub {
  [globalKey]?: FederationHub;
}

export function getWebSigningConfig(): {
  secret: string;
  privateKeyPem?: string;
} {
  return {
    secret: process.env.A2AMESH_SIGNING_SECRET ?? "a2amesh-vercel-demo-signing-secret-2026",
    privateKeyPem: process.env.A2AMESH_ED25519_PRIVATE_KEY,
  };
}

function buildConfig(baseUrl = "https://a2amesh.vercel.app"): FederationConfig {
  const { secret: hmacSecret, privateKeyPem: edPrivateKey } = getWebSigningConfig();
  const n8nWebhookUrl = process.env.A2AMESH_N8N_WEBHOOK_URL;

  return {
    agentName: "a2amesh Protocol Federation",
    agentDescription:
      "Agent2Agent (A2A) federation gateway exposing compliance MCP tools and n8n vendor onboarding workflows with JWS signing and HITL resumption.",
    baseUrl,
    version: "0.1.0",
    provider: {
      organization: "mtlgLabs",
      url: "https://mtlglabs.space",
    },
    signing: edPrivateKey
      ? {
          alg: "EdDSA",
          privateKeyPem: edPrivateKey,
          secret: hmacSecret,
          keyId: "a2amesh-ed25519",
        }
      : {
          alg: "HS256",
          secret: hmacSecret,
          keyId: "a2amesh-hmac-v1",
        },
    mcpServers: [
      {
        id: "compliance",
        name: "Compliance MCP Server",
        description: "Validates EU VAT format, screens vendor sanctions, and audits contract clauses.",
        transport: "in-process",
        requiredScopes: ["compliance:read"],
      },
    ],
    n8nWorkflows: [
      {
        id: "vendor-onboarding",
        name: "Vendor Onboarding & Contract Approval",
        description:
          "Screens vendor contracts, pauses in input-required above 10,000 EUR or when VAT ID is missing, and emits a signed compliance certificate.",
        tags: ["vendor", "onboarding", "approval", "contract", "vat", "n8n", "hitl"],
        approvalThresholdEur: 10000,
        requiredScopes: ["vendor:write"],
        ...(n8nWebhookUrl ? { webhookUrl: n8nWebhookUrl } : {}),
      },
    ],
    extraSkills: [
      {
        id: "orchestrator:route",
        name: "Federation Skill Orchestrator",
        description:
          "Routes inbound natural-language tasks across MCP tools and n8n workflows via BM25 and tag scoring.",
        tags: ["orchestrator", "routing", "bm25", "a2a"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["application/json", "text/plain"],
      },
    ],
  };
}

export function getFederationHub(): FederationHub {
  const g = globalThis as GlobalWithHub;
  if (!g[globalKey]) {
    const initialBase = process.env.NEXT_PUBLIC_APP_URL ?? "https://a2amesh.vercel.app";
    g[globalKey] = new FederationHub(buildConfig(initialBase), new InMemoryTaskStore());
  }
  return g[globalKey]!;
}

export function resolveRequestOrigin(request: Request): string {
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  }
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-A2A-Capability-Token, traceparent",
};
