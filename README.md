<p align="center">
  <img src="docs/images/logo.png?raw=true" alt="a2amesh Logo" width="130" style="border-radius: 24px;" />
</p>

<h1 align="center">a2amesh</h1>

<p align="center">
  Agent2Agent (A2A) protocol federation gateway, JWS-signed AgentCard registry, conformance test suite, and bidirectional MCP and n8n bridge.
</p>

<p align="center">
  <a href="https://github.com/alexandrmotologa/a2amesh/actions/workflows/ci.yml"><img src="https://github.com/alexandrmotologa/a2amesh/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178c6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Next.js-16.5-000000?logo=nextdotjs&logoColor=white" alt="Next.js" />
  <img src="https://img.shields.io/badge/Protocol-A2A_%2B_MCP-22c55e" alt="A2A + MCP" />
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" />
</p>

## Live Protocol Workbench Demo

<p align="center">
  <img src="docs/images/a2amesh_demo.gif?raw=true" alt="a2amesh interactive protocol workbench demo" width="100%" />
</p>

## Why a2amesh Exists

Teams running heterogeneous agent stacks often connect internal tools with one-off REST wrappers. MCP standardizes how one agent calls tools and reads resources (`tools/list`, `tools/call`), while the Agent2Agent (A2A) protocol standardizes horizontal agent discovery (`/.well-known/agent.json`), task negotiation (`tasks/send`, `tasks/sendSubscribe`), human-in-the-loop pauses (`input-required`), and typed `Artifact` exchange.

`a2amesh` sits at the boundary between both protocols and automation webhooks:
- Wraps MCP servers (`stdio` and Streamable HTTP) into A2A `AgentSkill` definitions with automatic `TextPart`/`DataPart` translation.
- Wraps `n8n` webhook workflows into A2A tasks that pause in `input-required` when a human approval gate triggers and resume on follow-up `tasks/send` calls.
- Signs federated `AgentCard` documents with Ed25519 or HMAC-SHA256 JWS signatures and enforces short-lived scoped capability tokens.
- Verifies third-party and local A2A servers with `a2amesh check`.

## Architecture

```
  A2A Client / Remote Peer
     |  GET /.well-known/agent.json
     |  POST /a2a (JSON-RPC 2.0 + SSE)
     v
  a2amesh Gateway
     |-- Auth Broker        (Ed25519 / HMAC JWS, Scoped Tokens, Trace Redaction)
     |-- Task State Machine (submitted -> working -> input-required -> completed)
     |-- Skill Router       (BM25 + TagOverlap - ScopeMissingPenalty)
     +-- Protocol Bridges
           |-- MCP Adapter  (stdio / HTTP tools/list -> skills, tools/call -> Artifact)
           |-- n8n Adapter  (webhook trigger + HITL pause/resume correlation)
           +-- A2A Peers    (remote discovery, circuit breaker, traceparent)
```

Read [docs/architecture.md](docs/architecture.md) for the state machine rules, routing formula, and stateless continuation token design.

## Workspace Structure

- `packages/protocol`: Canonical Zod schemas for `AgentCard`, `Task`, `Message`, `Part`, `Artifact`, JSON-RPC 2.0 envelopes, deterministic `TaskStateMachine`, BM25 `SkillRouter`, and task stores.
- `packages/auth`: Ed25519 and HMAC-SHA256 compact JWS card signing, capability token issuance and verification, HMAC webhook signatures, and PII/secret redaction.
- `packages/bridge`: `McpA2ABridge` (`stdio` and Streamable HTTP), `N8nA2ABridge` (webhook triggers and HITL pause/resume), and `FederationHub` with per-peer circuit breakers.
- `packages/conformance`: Automated A2A protocol compliance and SSRF-protected security suite.
- `apps/gateway`: Standalone CLI and HTTP/SSE server (`a2amesh serve`, `check`, `keygen`, `sign`, `verify`, `route`).
- `apps/web`: Next.js App Router application hosting live Vercel serverless A2A endpoints (`/.well-known/agent.json`, `/api/a2a`, `/api/validate`, `/api/route-score`) and the interactive protocol workbench.
- `examples`: Reference configuration and a runnable MCP compliance server (`examples/mcp-compliance-server.mjs`).

## Quick Start

Install dependencies and build all workspaces:

```bash
npm install
npm run build
npm test
```

Start the local federation gateway with the included MCP compliance server and `n8n` bridge preset:

```bash
node apps/gateway/dist/cli.js serve --config examples/a2amesh.config.json --port 8090
```

Run the conformance suite against the running gateway:

```bash
node apps/gateway/dist/cli.js check http://127.0.0.1:8090 --allow-private --hitl-probe
```

Start the Next.js protocol workbench and serverless endpoints locally:

```bash
npm run dev:web
```

## CLI Commands

- `a2amesh serve --config <path> --port <port>`: Starts the HTTP + SSE federation server (`/.well-known/agent.json`, `/a2a`, `/webhooks/n8n/:taskId`, `/health`, `/metrics`, `/traces`).
- `a2amesh check <url> [--strict] [--allow-private] [--hitl-probe] [--json]`: Audits any A2A endpoint against the conformance checks defined in [docs/conformance-spec.md](docs/conformance-spec.md).
- `a2amesh init [--mcp-cmd "..."] [--n8n-url <url>] [--out a2amesh.config.json]`: Generates a federation bridge configuration file.
- `a2amesh keygen [--alg ed25519|hmac]`: Generates signing keys for `AgentCard` JWS verification.
- `a2amesh sign <agent.json> --secret <key>` / `a2amesh verify <agent.json>`: Signs and verifies `AgentCard` payloads.
- `a2amesh route "<query>" --config <path>`: Prints `RouteScore` rankings across all configured MCP, `n8n`, and A2A skills.
- `a2amesh token --sub <caller> --scopes <s1,s2> --secret <hex>`: Issues a signed capability token for testing scope enforcement.

## Live `curl` Testing

Inspect the discovery card:

```bash
curl -sS http://127.0.0.1:8090/.well-known/agent.json
```

Dispatch a task over JSON-RPC 2.0:

```bash
curl -sS -X POST http://127.0.0.1:8090/a2a \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": "1",
    "method": "tasks/send",
    "params": {
      "id": "task-100",
      "sessionId": "session-1",
      "message": {
        "role": "user",
        "parts": [{ "type": "text", "text": "Verify EU VAT DE123456789 and screen vendor Nordic Cloud GmbH" }]
      }
    }
  }'
```

See [docs/vercel-deployment.md](docs/vercel-deployment.md) for Vercel endpoint details and multi-turn `input-required` resumption examples.

## Screenshots

### Multi-Protocol HITL Pause & SSE Wire Inspector

![a2amesh HITL Pause and Wire Inspector](docs/images/workbench-hitl.png?raw=true)

### Resumed Task Artifacts & FSM Transition Timeline

![a2amesh Completed Artifacts and FSM Timeline](docs/images/workbench-completed.png?raw=true)

### A2A Conformance & AgentCard Auditor (100/100)

![a2amesh Conformance Auditor](docs/images/conformance-auditor.png?raw=true)

### Responsive Mobile Layout (375px)

<p align="center">
  <img src="docs/images/mobile-responsive.png?raw=true" alt="a2amesh mobile responsive view" width="375" />
</p>

## License

MIT. See [LICENSE](LICENSE).
