import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
          },
        ],
        n8nWorkflows: [
          {
            id: "vendor-onboarding",
            name: "Vendor Onboarding",
            description: "Vendor onboarding with HITL pause above 10000 EUR",
            tags: ["vendor", "onboarding", "vat", "n8n"],
            approvalThresholdEur: 10000,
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
});
