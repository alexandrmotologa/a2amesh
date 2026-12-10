#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  generateEd25519KeyPair,
  generateHmacSecret,
  issueCapabilityToken,
  signAgentCard,
  verifyAgentCardSignature,
} from "@a2amesh/auth";
import {
  FederationHub,
  buildFederationConfigTemplate,
  type FederationConfig,
} from "@a2amesh/bridge";
import { runConformanceSuite } from "@a2amesh/conformance";
import { AgentCardSchema, SkillRouter } from "@a2amesh/protocol";
import { startGatewayServer } from "./server.js";

function parseFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags };
}

function defaultConfig(port: number): FederationConfig {
  return {
    agentName: "a2amesh Local Federation Gateway",
    agentDescription:
      "Federates MCP compliance tools and n8n HITL workflows behind a signed A2A JSON-RPC + SSE boundary.",
    baseUrl: `http://127.0.0.1:${port}`,
    version: "0.1.0",
    signing: {
      alg: "HS256",
      secret: process.env.A2AMESH_SIGNING_SECRET ?? generateHmacSecret(),
      keyId: "local-hmac-1",
    },
    mcpServers: [
      {
        id: "compliance",
        name: "Compliance MCP Server",
        transport: "in-process",
      },
    ],
    n8nWorkflows: [
      {
        id: "vendor-onboarding",
        name: "n8n Vendor Onboarding & Contract Approval",
        description:
          "Screens vendor contracts, pauses in input-required above 10,000 EUR or when VAT ID is missing, and compiles signed certificates.",
        tags: ["vendor", "onboarding", "approval", "contract", "vat"],
        approvalThresholdEur: 10000,
      },
    ],
  };
}

async function loadConfig(configPath?: string, port = 8090): Promise<FederationConfig> {
  if (!configPath) {
    return defaultConfig(port);
  }
  const raw = await readFile(resolve(configPath), "utf8");
  const parsed = JSON.parse(raw) as FederationConfig;
  if (!parsed.baseUrl) {
    parsed.baseUrl = `http://127.0.0.1:${port}`;
  }
  return parsed;
}

function printUsage(): void {
  console.log(`a2amesh CLI

Commands:
  a2amesh serve [--config path] [--port 8090] [--host 127.0.0.1] [--store path]
  a2amesh check <url> [--allow-private] [--strict] [--hitl-probe] [--json] [--secret hex] [--pubkey path]
  a2amesh keygen [--alg ed25519|hmac]
  a2amesh sign <agent.json> [--alg ed25519|hmac] [--secret hex] [--key pem-path] [--out path]
  a2amesh verify <agent.json> [--secret hex] [--pubkey pem-path]
  a2amesh route "<query>" [--config path] [--scopes s1,s2]
  a2amesh token --sub <caller> --scopes <s1,s2> --secret <hex> [--ttl 900]
  a2amesh init [--name "..."] [--mcp-cmd "..."] [--mcp-url url] [--n8n-url url] [--out a2amesh.config.json]`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h") {
    printUsage();
    return;
  }

  const { positional, flags } = parseFlags(rest);

  if (command === "serve") {
    const port = Number(flags.port ?? 8090);
    const host = typeof flags.host === "string" ? flags.host : "127.0.0.1";
    const config = await loadConfig(
      typeof flags.config === "string" ? flags.config : undefined,
      port
    );
    const handle = await startGatewayServer({
      config,
      port,
      host,
      storePath: typeof flags.store === "string" ? flags.store : undefined,
    });
    const skills = await handle.hub.discoverAllSkills();
    console.log(`a2amesh gateway listening on ${handle.url}`);
    console.log(`Discovery: ${handle.url}/.well-known/agent.json`);
    console.log(`JSON-RPC / SSE: ${handle.url}/a2a`);
    console.log(`Skills loaded (${skills.length}): ${skills.map((s) => s.id).join(", ")}`);

    const shutdown = async () => {
      await handle.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  if (command === "check") {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error("Usage: a2amesh check <url>");
      process.exit(1);
    }
    const pubKey =
      typeof flags.pubkey === "string"
        ? await readFile(resolve(flags.pubkey), "utf8")
        : undefined;

    const report = await runConformanceSuite({
      targetUrl,
      allowPrivate: Boolean(flags["allow-private"]),
      strict: Boolean(flags.strict),
      hitlProbe: Boolean(flags["hitl-probe"]),
      jwsSecret: typeof flags.secret === "string" ? flags.secret : undefined,
      jwsPublicKeyPem: pubKey,
    });

    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`A2A Conformance Report for ${report.targetUrl}`);
      console.log(
        `Score: ${report.score}/100 (${report.passed} PASS, ${report.warned} WARN, ${report.failed} FAIL) in ${report.durationMs}ms\n`
      );
      for (const check of report.checks) {
        console.log(`[${check.status}] ${check.id} (${check.durationMs}ms) - ${check.message}`);
      }
    }

    if (report.failed > 0) {
      process.exit(1);
    }
    return;
  }

  if (command === "keygen") {
    const alg = flags.alg === "hmac" ? "hmac" : "ed25519";
    if (alg === "hmac") {
      console.log(JSON.stringify({ alg: "HS256", secret: generateHmacSecret() }, null, 2));
    } else {
      console.log(JSON.stringify(generateEd25519KeyPair(), null, 2));
    }
    return;
  }

  if (command === "sign") {
    const file = positional[0];
    if (!file) {
      console.error("Usage: a2amesh sign <agent.json> [--alg ed25519|hmac]");
      process.exit(1);
    }
    const card = AgentCardSchema.parse(JSON.parse(await readFile(resolve(file), "utf8")));
    const alg = flags.alg === "ed25519" ? "EdDSA" : "HS256";
    const privateKeyPem =
      typeof flags.key === "string" ? await readFile(resolve(flags.key), "utf8") : undefined;
    const secret = typeof flags.secret === "string" ? flags.secret : undefined;
    const { card: signedCard, compactJws } = signAgentCard(card, {
      alg,
      privateKeyPem,
      secret,
    });

    const outPath = typeof flags.out === "string" ? resolve(flags.out) : resolve(file);
    await writeFile(outPath, JSON.stringify(signedCard, null, 2), "utf8");
    console.log(`Signed AgentCard written to ${outPath}`);
    console.log(`Compact JWS: ${compactJws}`);
    return;
  }

  if (command === "verify") {
    const file = positional[0];
    if (!file) {
      console.error("Usage: a2amesh verify <agent.json>");
      process.exit(1);
    }
    const card = AgentCardSchema.parse(JSON.parse(await readFile(resolve(file), "utf8")));
    const publicKeyPem =
      typeof flags.pubkey === "string"
        ? await readFile(resolve(flags.pubkey), "utf8")
        : undefined;
    const secret = typeof flags.secret === "string" ? flags.secret : undefined;
    const res = verifyAgentCardSignature(card, { publicKeyPem, secret });
    console.log(JSON.stringify(res, null, 2));
    if (!res.valid) process.exit(1);
    return;
  }

  if (command === "route") {
    const query = positional.join(" ");
    if (!query) {
      console.error('Usage: a2amesh route "<query>" [--config path]');
      process.exit(1);
    }
    const config = await loadConfig(typeof flags.config === "string" ? flags.config : undefined);
    const hub = new FederationHub(config);
    const skills = await hub.discoverAllSkills();
    const scopes =
      typeof flags.scopes === "string"
        ? flags.scopes.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined;
    const router = new SkillRouter();
    const ranked = router.rank(query, skills, scopes);
    await hub.close();

    console.log(`RouteScore rankings for "${query}":\n`);
    for (const item of ranked) {
      console.log(
        `${item.skill.id.padEnd(36)} score=${item.score.toFixed(4)} (bm25=${item.bm25}, tag=${item.tagOverlap}, penalty=${item.scopePenalty})`
      );
    }
    return;
  }

  if (command === "token") {
    const sub = typeof flags.sub === "string" ? flags.sub : "a2a-client";
    const scopes =
      typeof flags.scopes === "string"
        ? flags.scopes.split(",").map((s) => s.trim()).filter(Boolean)
        : ["*"];
    const secret =
      typeof flags.secret === "string"
        ? flags.secret
        : process.env.A2AMESH_SIGNING_SECRET ?? "a2amesh-dev-ephemeral-secret";
    const ttlSeconds = Number(flags.ttl ?? 900);
    console.log(issueCapabilityToken({ sub, scopes, secret, ttlSeconds }));
    return;
  }

  if (command === "init") {
    const generated = buildFederationConfigTemplate({
      agentName: typeof flags.name === "string" ? flags.name : undefined,
      baseUrl: typeof flags.url === "string" ? flags.url : undefined,
      mcpId: typeof flags["mcp-id"] === "string" ? flags["mcp-id"] : undefined,
      mcpCommand: typeof flags["mcp-cmd"] === "string" ? flags["mcp-cmd"] : undefined,
      mcpUrl: typeof flags["mcp-url"] === "string" ? flags["mcp-url"] : undefined,
      n8nWebhookUrl: typeof flags["n8n-url"] === "string" ? flags["n8n-url"] : undefined,
      approvalThresholdEur: flags.threshold ? Number(flags.threshold) : undefined,
    });

    const outFile = typeof flags.out === "string" ? flags.out : "a2amesh.config.json";
    await writeFile(resolve(outFile), `${JSON.stringify(generated, null, 2)}\n`, "utf8");
    console.log(`Generated configuration at ${resolve(outFile)}`);
    console.log(`Run: a2amesh serve --config ${outFile} --port 8090`);
    return;
  }

  console.error(`Unknown command: ${command}`);
  printUsage();
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
