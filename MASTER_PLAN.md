# `a2amesh`: Architecture, Engineering & Vercel Deployment Master Plan
> **Agent2Agent (A2A) Protocol Federation Gateway, Signed `AgentCard` Registry, and A2A ↔ MCP ↔ `n8n` Interoperability Bridge**  
> **Target Positioning:** AI Systems Architect • Agent Platform Engineer • MCP & Multi-Agent Protocol Specialist  
> **Ecosystem Synergy:** Extends `mcp-studio` and Anthropic MCP / OpenAI Agents certifications into full A2A cross-vendor federation

---

## 1. Executive Summary & Strategic Positioning

### 1.1 The Cross-Vendor Agent Interoperability Problem
Modern enterprise deployments span heterogeneous agent stacks: Google ADK / Vertex agents, LangGraph Python services, OpenAI Assistants/Agents, MCP tool servers, and `n8n` webhook automations. Without a standardized discovery and task-negotiation fabric:
1. **Fragmented Bespoke Integrations**: Teams build brittle point-to-point REST glue between every internal agent and automation webhook, bypassing capability discovery and standardized streaming states.
2. **MCP vs. A2A Confusion**: **MCP** excels at connecting *an agent to tools/data* (`tools/call`, `resources/read`), while **A2A (Agent2Agent Protocol)** standardizes *horizontal agent-to-agent delegation* (`/.well-known/agent.json` AgentCards, JSON-RPC 2.0 `tasks/send`, `tasks/sendSubscribe` SSE, `input-required` pauses, and typed Artifacts). Enterprise teams lack an adapter unifying A2A, MCP, and `n8n`.
3. **Zero Trust & Governance Blind Spots**: Exposing autonomous agents across organizational boundaries without capability-scoped JWT/OAuth2.1 tokens, schema-validated task artifacts, and immutable negotiation logs creates critical lateral-movement security risks.

### 1.2 Differentiation from Existing Portfolio (`0% Overlap`)
- **`mcp-studio`**: Desktop Electron IDE for inspecting single MCP servers (`stdio` / `SSE`).
- **`toolcraft`**: Compiles OpenAPI 3.1 REST specs into Go MCP servers.
- **`swarmpulse`**: Passive observability sentinel detecting Ping-Pong loops and Tarjan deadlocks inside internal agent swarms.
- **`a2amesh`** *(This Project)*: Active **protocol federation gateway, conformance verifier, and bidirectional bridge** implementing the **Agent2Agent (A2A) JSON-RPC + SSE specification**, exposing MCP servers and `n8n` webhooks as discoverable A2A `AgentCard` peers.

### 1.3 Portfolio, GitHub, `mtlg.site`, `mtlglabs.space` & LinkedIn Positioning
- **Why Recruiter & LinkedIn Signal is High**: Directly operationalizes your verified **Anthropic MCP: Advanced Topics** and **OpenAI Agents and Workflows** credentials alongside the emerging **A2A standard** inside an interactive live protocol simulator.
- **GitHub Metadata Coupling (8–12 Topics)**:
  - *Primary Domain*: `agent2agent`, `a2a-protocol`, `agent-federation`
  - *Protocols / Formats*: `model-context-protocol`, `json-rpc`, `server-sent-events`
  - *Engineering Patterns*: `capability-discovery`, `oauth2`, `protocol-bridge`
  - *Stack / Category*: `go`, `typescript`, `vercel`

---

## 2. System Architecture

```
+-----------------------------------------------------------------------+
|                     External A2A / MCP Ecosystem                      |
|  A2A Client Agent  |  Remote A2A Agents  |  MCP Servers  | n8n Flows  |
+-----------------------------------------------------------------------+
            |                   ^                 ^              ^
  JSON-RPC 2.0 / SSE            |                 |              |
  GET /.well-known/agent.json   |                 |              |
            v                   |                 |              |
+-----------------------------------------------------------------------+
|                       a2amesh Federation Gateway                      |
|                                                                       |
|  +---------------------------+     +-------------------------------+  |
|  | Signed AgentCard Registry |<--->| Capability & Skill Matcher    |  |
|  | - Validates schemas       |     | - Cosine + Tag skill routing  |  |
|  | - HMAC/Ed25519 signatures |     | - OAuth2.1 / Scope Enforcer   |  |
|  +---------------------------+     +-------------------------------+  |
|                                                    |                  |
|                                                    v                  |
|  +-----------------------------------------------------------------+  |
|  |                  A2A Task State Machine Engine                  |  |
|  |  States: submitted -> working -> input-required -> completed    |  |
|  |  - Streaming SSE emitter (TaskStatusUpdate & ArtifactUpdate)    |  |
|  |  - Push notification webhook dispatcher with HMAC signatures    |  |
|  +-----------------------------------------------------------------+  |
|                         /                       \                     |
|                        v                         v                    |
|  +---------------------------+     +-------------------------------+  |
|  | MCP Protocol Adapter      |     | n8n Webhook Adapter           |  |
|  | - Exposes MCP tools as    |     | - Wraps n8n workflows into    |  |
|  |   A2A Skills automatically|     |   discoverable AgentCards     |  |
|  | - Handles input-required  |     | - Maps HITL pause -> A2A state|  |
|  +---------------------------+     +-------------------------------+  |
+-------------------------------------|---------------------------------+
                                      |
             +------------------------+------------------------+
             v                                                 v
+-------------------------------+         +-----------------------------+
|  Go/TS Gateway & Conformance  |         |  Vercel Live Protocol Lab   |
|  - `a2amesh serve` (:8090)    |         |  - Live Multi-Agent Bus     |
|  - `a2amesh check` (A2A suite)|         |  - Real JSON-RPC + SSE Log  |
|  - Generates bridge configs   |         |  - Interactive HITL Resume  |
+-------------------------------+         +-----------------------------+
```

---

## 3. Protocol Specifications & State Machine Mathematics

### 3.1 A2A AgentCard Discovery & Cryptographic Integrity
Each bridged agent publishes a canonical JSON document at `GET /.well-known/agent.json`:
- Required capabilities: `streaming`, `pushNotifications`, `stateTransitionHistory`.
- Skill vector: `skills[]` with `{id, name, description, tags, inputModes, outputModes}`.
- `a2amesh` signs federated cards using **Ed25519 / HMAC-SHA256 JWS**, preventing rogue agent spoofing in multi-tenant registries.

### 3.2 Deterministic Task Finite State Machine (FSM)
Let every federated task $\tau$ hold monotonic state $S(\tau) \in \mathcal{Q}$:

$$\mathcal{Q} = \{\texttt{submitted}, \texttt{working}, \texttt{input-required}, \texttt{completed}, \texttt{failed}, \texttt{canceled}\}$$

Valid transition matrix $\delta$:
- $\texttt{submitted} \to \texttt{working}$
- $\texttt{working} \to \texttt{input-required} \mid \texttt{completed} \mid \texttt{failed} \mid \texttt{canceled}$
- $\texttt{input-required} \to \texttt{working} \mid \texttt{canceled}$ (resumed via `tasks/send` referencing the exact `taskId` and `sessionId`).
- Terminal absorbing states: $\{\texttt{completed}, \texttt{failed}, \texttt{canceled}\}$.

Any invalid protocol transition emitted by a downstream backend is trapped by the bridge and reported in the **A2A Conformance Auditor**.

### 3.3 Skill Routing Score Across Heterogeneous Registries
Given an incoming natural-language task intent $q$ and registered skills $\{s_1, \dots, s_K\}$ spanning A2A peers, MCP tool schemas, and `n8n` triggers:

$$\text{RouteScore}(q, s_i) = \alpha \cdot \text{BM25}(q, \text{Desc}(s_i)) + \beta \cdot \text{TagOverlap}(q, \text{Tags}(s_i)) - \gamma \cdot \mathbf{1}_{\text{scope\_missing}}(s_i)$$

### 3.4 MCP-to-A2A & `n8n`-to-A2A Translation Contract
- **MCP Server Bridge**: Queries `tools/list`, wraps each tool schema as an A2A `Skill`, accepts A2A `Part` payloads (`TextPart` / `DataPart`), invokes `tools/call`, and emits A2A `Artifact` chunks over SSE.
- **`n8n` Workflow Bridge**: Maps an incoming A2A `tasks/send` into an `n8n` webhook trigger with correlation ID; if the workflow pauses at an HITL Slack step, emits A2A state `input-required` until the approval callback resolves the task to `completed`.

---

## 4. Component Design & Subsystems

### 4.1 Core Gateway & Protocol Engine (`core/` — Go + TypeScript Parity)
- High-speed router handling `GET /.well-known/agent.json`, `POST /a2a` (`tasks/send`, `tasks/get`, `tasks/cancel`, `tasks/pushNotification/set`), and SSE `tasks/sendSubscribe`.
- Strict JSON-RPC 2.0 validator (`id`, `jsonrpc: "2.0"`, typed error codes `-32602`, `-32001` TaskNotFound).

### 4.2 A2A Conformance Test Harness (`packages/conformance`)
- Automated compliance suite that probes any external A2A URL (or internal bridged agent) and validates:
  - AgentCard schema validity & CORS headers
  - SSE frame formatting (`TaskStatusUpdateEvent`, `final: true` termination)
  - Idempotent `tasks/get` history consistency
  - Malformed input rejection and `input-required` round-trip resume.

### 4.3 Security & Capability Broker (`packages/auth`)
- Generates short-lived scoped tokens restricting which caller AgentCard may invoke specific downstream MCP tools or `n8n` workflows.
- Redacts bearer tokens and PII in persisted trace logs before rendering telemetry.

---

## 5. Dual Deployment Strategy: Local Bridge + Vercel Live Protocol Playground

### 5.1 Vercel Free-Tier Architecture (`apps/web` — Next.js App Router + Real Serverless A2A Endpoints)
Unlike local-only proxies, `a2amesh` runs **real live HTTP/SSE A2A protocol endpoints directly on Vercel Serverless Functions** alongside the visual cockpit:
- **Live Hosted Endpoints Visitors Can Curl**:
  - `GET https://a2amesh.vercel.app/.well-known/agent.json`
  - `POST https://a2amesh.vercel.app/api/a2a` (real JSON-RPC 2.0 handler returning valid A2A `Task` objects + Artifact schemas!)
- **Interactive Protocol Negotiation Cockpit**:
  1. **Federated Topology View**: Live 3-peer mesh showing *Orchestrator Agent (OpenAI A2A)* delegating subtasks to *CRM Automation (`n8n` Bridge)* and *Compliance Auditor (`MCP` Bridge)*.
  2. **Multi-Turn `input-required` Interactive Pause**: Visitors launch a *"Vendor Onboarding & Contract Approval"* federated task; the `n8n` agent reaches an approval threshold, switches the live SSE state to `input-required` with a prompt form, and lets the visitor approve/provide missing VAT ID directly in the UI to resume execution to `completed`!
  3. **Live JSON-RPC Wire Inspector**: Side-by-side raw protocol frames (`Request`, `SSE Status Events`, `Artifact DataPart`, `AgentCard JWS signature`) with 1-click *Copy as cURL*.
  4. **A2A AgentCard Validator**: Paste any public or custom `agent.json` to run real schema & capability checks live in the browser.
- **UI & Craft Guarantees**:
  - Clean dark-tech protocol typography (`tabular-nums` for latencies/IDs), zero decorative AI fluff.
  - Strict `white-space: nowrap; flex-shrink: 0;` across all state pills (`submitted`, `working`, `input-required`, `completed`), tabs, and action buttons.
  - Responsive layouts audited at `320px`, `375px`, `768px`, `1024px`, `1440px`, `1920px` + `accesslumens` WCAG AA verification.

---

## 6. Portfolio, `mtlg.site`, `mtlglabs.space`, Resume & LinkedIn Rollout

### 6.1 Integration into `mtlg.site` & `mtlglabs.space`
- Add under `ai` / `devtools` in `projects.json`:
  - `catPill`: `"A2A & MCP Protocol Bridge"`
  - `tagsLabs`: `["A2A Protocol", "MCP", "n8n Bridge", "JSON-RPC SSE", "AI"]`
  - `demoUrl`: `"https://a2amesh.vercel.app"`
- Cross-link directly with `mcp-studio` and `n8n-enterprise-ai-pack` in README architecture diagrams.

### 6.2 LinkedIn & Recruiter Hook
- Highlight the **first-mover advantage**: pairing verified **Anthropic MCP Certification** + **OpenAI Agents Certification** with a live working **A2A↔MCP↔n8n Bridge** visitors can actually `curl` against Vercel.
- 40s video demo flow: Show `curl /.well-known/agent.json` -> dispatch federated task -> trigger `input-required` pause -> resume via JSON-RPC -> inspect compiled Artifact + MCP tool trace.

---

## 7. Directory Structure

```
B:\workgit\a2amesh\
├── packages/
│   ├── protocol/                    # Full A2A JSON-RPC 2.0, AgentCard & Artifact TypeScript/Zod spec
│   ├── bridge/                      # A2A <-> MCP stdio/SSE adapter & A2A <-> n8n webhook adapter
│   ├── conformance/                 # Automated A2A protocol compliance & security fuzzer
│   └── auth/                        # JWS AgentCard signer & scoped capability verification
├── apps/
│   ├── gateway/                     # Standalone CLI & HTTP/SSE federation server (`a2amesh serve`)
│   └── web/                         # Vercel Next.js App Router live A2A endpoints + visual workbench
│       ├── app/.well-known/agent.json/route.ts
│       ├── app/api/a2a/route.ts     # Live JSON-RPC + SSE simulator endpoints
│       ├── app/api/validate/route.ts# Live AgentCard & Conformance checker
│       └── components/              # Federation Graph, SSE Wire Inspector, HITL Resume Card
├── examples/                        # Ready-to-run A2A + MCP + n8n federation config presets
├── tests/                           # FSM transition tests, JSON-RPC schema tests, Playwright E2E
├── .github/workflows/ci.yml
├── vercel.json
├── package.json
├── README.md
└── MASTER_PLAN.md
```

---

## 8. Implementation & Verification Roadmap

1. **Phase 1: Canonical A2A Types & FSM Core**: Implement complete Zod schemas for `AgentCard`, `Task`, `Message`, `Part`, `Artifact`, strict FSM transition guards, `SkillRouter` (BM25 + TagOverlap + ScopePenalty), and pluggable `TaskStore` (`InMemoryTaskStore`, `FileTaskStore`).
2. **Phase 2: Crypto, Auth & Signed Continuation Tokens**: Build Ed25519/HMAC-SHA256 JWS `AgentCard` signing and verification, scoped capability tokens, PII/secret redaction for traces, HMAC-SHA256 webhook signatures, and stateless signed continuation tokens for serverless HITL resumption.
3. **Phase 3: Bidirectional MCP & `n8n` Bridges**: Build `McpA2ABridge` (`stdio` child process and `Streamable HTTP` MCP transport), `N8nA2ABridge` (webhook trigger + HITL `input-required` pause/resume + callback correlation), and `FederationHub` with remote `AgentCard` discovery, W3C `traceparent` propagation, and circuit breaker protection.
4. **Phase 4: Conformance Suite & CLI**: Implement `a2amesh check` protocol & security verifier (discovery, JWS integrity, JSON-RPC 2.0 error codes, FSM idempotency, SSE streaming, HITL round-trip, SSRF guard) and `a2amesh serve` / `keygen` / `sign` / `verify` / `route` CLI commands.
5. **Phase 5: Vercel Live Endpoints & Interactive Studio**: Deploy live `/.well-known/agent.json`, `/api/a2a`, `/api/validate`, and `/api/route-score` serverless endpoints alongside the visual protocol cockpit; audit responsive UI across `320px` to `1920px` and `accesslumens` WCAG AA.
6. **Phase 6: End-to-End Verification & Portfolio Sync**: Run full unit, integration, and Playwright E2E suites, verify live `curl` commands against the server and Vercel URL, and finalize repository documentation (visual assets such as screenshots, GIFs, and logo belong to the final portfolio stage).

---

## 9. Additional Engineering Improvements (Beyond Baseline Plan)

1. **Stateless Signed Continuation Tokens (`a2a_resume_token`) for Serverless HITL**: On Vercel Serverless Functions, consecutive HTTP calls (`tasks/send` -> `input-required` -> `tasks/send` resume) may hit different ephemeral instances. Embedding an HMAC-signed continuation state payload inside the `input-required` task metadata and accepting it on resume allows multi-turn HITL workflows to complete deterministically without requiring an external Redis database on the free tier.
2. **Real In-Process & Stdio Reference MCP Compliance Server (`examples/mcp-compliance-server.mjs`)**: Rather than simulating MCP responses, `a2amesh` includes a working MCP server implementing `initialize`, `tools/list`, and `tools/call` (`check_vendor_sanctions`, `validate_vat_format`, `audit_contract_clauses`), executable both over `stdio` in the CLI gateway and in-process on Vercel Serverless.
3. **W3C `traceparent` & `x-a2a-trace-id` Distributed Trace Propagation**: Every inbound A2A task attaches a W3C trace context header propagated to downstream MCP tool calls, remote A2A peers, and `n8n` webhooks, recorded with automatic PII/bearer-token redaction.
4. **SSRF Protection in `a2amesh check` & `/api/validate`**: The web validator and conformance runner resolve and reject loopback, link-local (`169.254.0.0/16`), and RFC1918 private IP ranges by default unless explicitly permitted for local CLI testing (`--allow-private`), preventing server-side request forgery on the hosted endpoint.
5. **Per-Peer Circuit Breaker & Timeout Guard**: Remote A2A and `n8n` downstream targets track consecutive failures (`closed` -> `open` -> `half-open`) so one stalled external webhook does not block the entire federation router.
6. **Operational Observability (`GET /health`, `GET /metrics`)**: Exposes JSON and Prometheus-formatted counters for task states, transition rejections, route scores, and downstream latencies.
