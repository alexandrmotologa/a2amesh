# Architecture

`a2amesh` connects Agent2Agent (A2A) clients, Model Context Protocol (MCP) servers, and `n8n` webhook workflows behind a single JSON-RPC 2.0 and Server-Sent Events (SSE) boundary.

## System Topology

```
External A2A Client / Remote Peer
  |
  | GET /.well-known/agent.json
  | POST /a2a (JSON-RPC 2.0: tasks/send, tasks/sendSubscribe, tasks/get, tasks/cancel)
  v
a2amesh Federation Gateway
  |-- Auth & Crypto Broker (packages/auth)
  |     - Ed25519 / HMAC-SHA256 JWS AgentCard signing
  |     - Short-lived scoped capability tokens
  |     - Trace PII and bearer-token redaction
  |-- Protocol & FSM Engine (packages/protocol)
  |     - Canonical Zod schemas (AgentCard, Task, Message, Part, Artifact)
  |     - Deterministic finite state machine with invalid-transition trapping
  |     - BM25 + tag-overlap + scope-penalty skill router
  |-- Bidirectional Bridges (packages/bridge)
        |-- MCP Adapter: stdio & Streamable HTTP -> A2A Skill + Artifact
        |-- n8n Adapter: webhook trigger + HITL input-required pause & resume
        |-- Remote A2A Peer Adapter: discovery, circuit breaker, traceparent forwarding
```

## Task State Machine

Every federated task tracks a state `S(tau)` from the set:

`{ submitted, working, input-required, completed, failed, canceled }`

Allowed transitions:
- `submitted` -> `working`, `canceled`, `failed`
- `working` -> `input-required`, `completed`, `failed`, `canceled`
- `input-required` -> `working`, `completed`, `failed`, `canceled`
- `completed`, `failed`, `canceled` are terminal absorbing states.

Any backend adapter or downstream peer that emits an out-of-order state transition is stopped by the `TaskStateMachine` guard with JSON-RPC error `-32005` (`InvalidStateTransition`). Every valid transition appends an entry to `statusHistory` with an ISO-8601 timestamp.

## Skill Routing Formula

When an incoming `tasks/send` request omits an explicit target skill or targets the federation orchestrator, `SkillRouter` ranks registered skills `{s_1, ..., s_K}` across local MCP tools, `n8n` workflows, and remote A2A peers:

```
RouteScore(q, s_i) = alpha * BM25(q, Desc(s_i)) + beta * TagOverlap(q, Tags(s_i)) - gamma * ScopeMissing(s_i)
```

- `BM25(q, Desc(s_i))` computes term frequency and inverse document frequency over each skill's name and description (`k1 = 1.5`, `b = 0.75`).
- `TagOverlap(q, Tags(s_i))` computes normalized token overlap between the query and skill tags.
- `ScopeMissing(s_i)` equals `1` when the caller's capability token lacks a scope required by `s_i`, applying penalty `gamma`.

## Stateless Serverless Continuation for HITL

Human-in-the-loop workflows pause in `input-required` while waiting for an external approval or missing field (such as a vendor VAT ID). In ephemeral serverless environments like Vercel Functions, the follow-up `tasks/send` call can reach a fresh instance.

To keep multi-turn resumption deterministic without requiring an external Redis cluster, `a2amesh` attaches an HMAC-SHA256 signed continuation envelope (`a2a_resume_token`) inside the `input-required` task metadata. When the client sends the follow-up `tasks/send` with the same `taskId` and `sessionId` (or supplies the continuation token in metadata), the gateway verifies the signature and expiration, restores the paused FSM context, executes the remaining adapter steps, and transitions the task to `completed`.

## Distributed Tracing and Redaction

Inbound requests attach or propagate a W3C `traceparent` header and an `x-a2a-trace-id` identifier across MCP subprocess calls, `n8n` webhook payloads, and remote A2A peer requests. Before persisting or returning trace logs, the redactor strips `Bearer` tokens, `sk-*` API keys, email addresses, and sensitive tax identifiers.
