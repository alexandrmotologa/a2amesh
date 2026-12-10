import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueCapabilityToken } from "@a2amesh/auth";
import { buildFederationConfigTemplate } from "@a2amesh/bridge";
import { startGatewayServer, type GatewayServerHandle } from "@a2amesh/gateway";
import { runConformanceSuite } from "@a2amesh/conformance";

describe("Stdio MCP + n8n Gateway Integration & Conformance", () => {
  let gateway: GatewayServerHandle;
  const secret = "integration-test-hmac-secret";

  beforeAll(async () => {
    gateway = await startGatewayServer({
      port: 0,
      config: {
        agentName: "a2amesh Integration Gateway",
        agentDescription: "Integration test gateway with real stdio MCP server and n8n HITL bridge",
        baseUrl: "http://127.0.0.1:0",
        version: "0.1.0",
        signing: {
          alg: "HS256",
          secret,
          keyId: "int-test-1",
        },
        mcpServers: [
          {
            id: "compliance",
            name: "Compliance Stdio MCP",
            transport: "stdio",
            command: "node",
            args: [resolve(process.cwd(), "examples/mcp-compliance-server.mjs")],
            requiredScopes: ["compliance:read"],
          },
        ],
        n8nWorkflows: [
          {
            id: "vendor-onboarding",
            name: "Vendor Onboarding",
            description: "Vendor onboarding with HITL pause above 10000 EUR",
            tags: ["vendor", "onboarding", "vat", "n8n"],
            approvalThresholdEur: 10000,
            requiredScopes: ["vendor:write"],
          },
        ],
      },
    });
  });

  afterAll(async () => {
    await gateway.close();
  });

  it("discovers real stdio MCP tools and serves signed /.well-known/agent.json", async () => {
    const res = await fetch(`${gateway.url}/.well-known/agent.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-a2a-signature")).toBeTruthy();
    const card = (await res.json()) as { skills: Array<{ id: string }> };
    const skillIds = card.skills.map((s) => s.id);
    expect(skillIds).toContain("mcp:compliance:validate_vat_format");
    expect(skillIds).toContain("mcp:compliance:check_vendor_sanctions");
    expect(skillIds).toContain("n8n:vendor-onboarding");
  });

  it("executes real stdio MCP tool via A2A tasks/send", async () => {
    const res = await fetch(`${gateway.url}/a2a`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "mcp-1",
        method: "tasks/send",
        params: {
          id: "task-mcp-vat-1",
          sessionId: "sess-int-1",
          message: {
            role: "user",
            parts: [
              {
                type: "data",
                data: {
                  skillId: "mcp:compliance:validate_vat_format",
                  vatId: "DE123456789",
                  country: "DE",
                },
              },
            ],
          },
        },
      }),
    });

    const json = (await res.json()) as {
      result: { status: { state: string }; artifacts: Array<{ parts: Array<{ data: { valid: boolean } }> }> };
    };
    expect(json.result.status.state).toBe("completed");
    expect(json.result.artifacts[0].parts[0].data.valid).toBe(true);
  });

  it("passes the full A2A conformance suite including SSE and HITL round-trip", async () => {
    const report = await runConformanceSuite({
      targetUrl: gateway.url,
      allowPrivate: true,
      strict: true,
      hitlProbe: true,
      jwsSecret: secret,
    });

    expect(report.failed).toBe(0);
    expect(report.score).toBe(100);
    expect(report.checks.some((c) => c.id === "sse.subscribe" && c.status === "PASS")).toBe(true);
    expect(report.checks.some((c) => c.id === "fsm.hitl_roundtrip" && c.status === "PASS")).toBe(
      true
    );
  });

  it("executes the composite orchestrator:onboard-and-audit pipeline across MCP and n8n", async () => {
    const taskId = "task-composite-1";
    const pauseRes = await fetch(`${gateway.url}/a2a`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "comp-1",
        method: "tasks/send",
        params: {
          id: taskId,
          sessionId: "sess-comp-1",
          message: {
            role: "user",
            parts: [
              {
                type: "data",
                data: {
                  skillId: "orchestrator:onboard-and-audit",
                  vendorName: "Nordic Cloud GmbH",
                  country: "DE",
                  contractValueEur: 24500,
                },
              },
            ],
          },
        },
      }),
    });

    const pauseJson = (await pauseRes.json()) as {
      result: {
        status: { state: string };
        artifacts: Array<{ name: string }>;
        metadata: { hops: Array<{ target: string; skillId: string }>; a2a_resume_token: string };
      };
    };
    expect(pauseJson.result.status.state).toBe("input-required");
    expect(pauseJson.result.metadata.hops).toHaveLength(3);
    expect(pauseJson.result.artifacts.map((a) => a.name)).toEqual([
      "mcp-check_vendor_sanctions-output",
      "mcp-audit_contract_clauses-output",
    ]);

    const resumeRes = await fetch(`${gateway.url}/a2a`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "comp-2",
        method: "tasks/send",
        params: {
          id: taskId,
          sessionId: "sess-comp-1",
          message: {
            role: "user",
            parts: [
              {
                type: "data",
                data: {
                  vatId: "DE123456789",
                  approvalDecision: "approved",
                  approverEmail: "cfo@nordiccloud.example",
                },
              },
            ],
          },
          metadata: {
            a2a_resume_token: pauseJson.result.metadata.a2a_resume_token,
          },
        },
      }),
    });

    const resumeJson = (await resumeRes.json()) as {
      result: {
        status: { state: string };
        artifacts: Array<{ name: string }>;
        metadata: { hops: Array<{ target: string }> };
      };
    };
    expect(resumeJson.result.status.state).toBe("completed");
    expect(resumeJson.result.metadata.hops.length).toBeGreaterThanOrEqual(4);
    expect(
      resumeJson.result.artifacts.some((a) => a.name === "federated-onboarding-audit-bundle")
    ).toBe(true);
  });

  it("auto-routes natural-language intent via BM25 and enforces Bearer capability scopes", async () => {
    const readOnlyToken = issueCapabilityToken({
      sub: "auditor-readonly",
      scopes: ["compliance:read"],
      secret,
    });

    // Allowed MCP call via natural language auto-routing
    const okRes = await fetch(`${gateway.url}/a2a`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${readOnlyToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "auth-ok",
        method: "tasks/send",
        params: {
          id: "task-auth-ok",
          message: {
            role: "user",
            parts: [{ type: "text", text: "validate european vat DE123456789" }],
          },
        },
      }),
    });
    const okJson = (await okRes.json()) as {
      result: { status: { state: string }; metadata: { activeSkillId: string; route?: { bm25: number } } };
    };
    expect(okJson.result.status.state).toBe("completed");
    expect(okJson.result.metadata.activeSkillId).toBe("mcp:compliance:validate_vat_format");
    expect(okJson.result.metadata.route?.bm25).toBeGreaterThan(0);

    // Denied n8n call when only compliance:read scope is granted
    const deniedRes = await fetch(`${gateway.url}/a2a`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${readOnlyToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "auth-deny",
        method: "tasks/send",
        params: {
          id: "task-auth-deny",
          message: {
            role: "user",
            parts: [{ type: "data", data: { skillId: "n8n:vendor-onboarding", contractValueEur: 5000 } }],
          },
        },
      }),
    });
    const deniedJson = (await deniedRes.json()) as {
      result: { status: { state: string; message?: { parts: Array<{ text?: string }> } } };
    };
    expect(deniedJson.result.status.state).toBe("failed");
    expect(deniedJson.result.status.message?.parts[0]?.text).toContain("Missing required scope");

    // Expired token rejected
    const expiredToken = issueCapabilityToken({
      sub: "expired-caller",
      scopes: ["*"],
      secret,
      ttlSeconds: -60,
    });
    const expRes = await fetch(`${gateway.url}/a2a`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${expiredToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "auth-exp",
        method: "tasks/send",
        params: {
          id: "task-auth-exp",
          message: { role: "user", parts: [{ type: "text", text: "validate vat DE123456789" }] },
        },
      }),
    });
    const expJson = (await expRes.json()) as {
      result: { status: { state: string; message?: { parts: Array<{ text?: string }> } } };
    };
    expect(expJson.result.status.state).toBe("failed");
    expect(expJson.result.status.message?.parts[0]?.text).toContain("expired");
  });

  it("generates valid federation configuration templates", () => {
    const cfg = buildFederationConfigTemplate({
      agentName: "Custom Bridge",
      mcpCommand: "npx -y @modelcontextprotocol/server-filesystem /tmp",
      n8nWebhookUrl: "https://n8n.example.com/webhook/a2a",
    });
    expect(cfg.agentName).toBe("Custom Bridge");
    expect(cfg.mcpServers?.[0]?.command).toBe("npx");
    expect(cfg.mcpServers?.[0]?.args).toEqual(["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]);
    expect(cfg.n8nWorkflows?.[0]?.webhookUrl).toBe("https://n8n.example.com/webhook/a2a");
  });
});
