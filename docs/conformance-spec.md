# A2A Conformance Specification

`a2amesh check <url>` and `POST /api/validate` run a deterministic conformance and security suite against any Agent2Agent endpoint.

## Checks Executed

1. **Discovery Availability (`discovery.fetch`)**
   Sends `GET /.well-known/agent.json` and verifies HTTP `200`, `application/json` content type, and permissive or explicit CORS headers.
2. **AgentCard Schema (`discovery.schema`)**
   Validates `name`, `url`, `version`, `capabilities` (`streaming`, `pushNotifications`, `stateTransitionHistory`), and `skills[]` against the canonical Zod specification.
3. **Cryptographic Integrity (`security.jws`)**
   Inspects `X-A2A-Signature` headers or embedded `signatures` JWS objects. Verifies Ed25519 or HMAC-SHA256 signatures when a public key or shared secret is provided, and reports a warning when the card is unsigned.
4. **JSON-RPC 2.0 Error Handling (`rpc.errors`)**
   Probes unknown methods (expects `-32601`), malformed parameter payloads (expects `-32602`), and nonexistent task lookups via `tasks/get` (expects `-32001`).
5. **Task Dispatch & Idempotent Retrieval (`fsm.send_and_get`)**
   Dispatches a probe `tasks/send` request, asserts a valid initial or completed `Task` state, calls `tasks/get` with the returned `taskId`, and confirms consistent `id` and monotonic `statusHistory`.
6. **Terminal Cancel Guard (`fsm.cancel_terminal`)**
   Sends `tasks/cancel` against a task already in a terminal state (`completed`, `failed`, or `canceled`) and verifies error code `-32002` (`TaskNotCancelable`).
7. **SSE Streaming Contract (`sse.subscribe`)**
   When `capabilities.streaming` is `true`, calls `tasks/sendSubscribe` and parses `text/event-stream` frames, verifying valid `TaskStatusUpdateEvent` or `TaskArtifactUpdateEvent` JSON payloads and a terminating event with `final: true`.
8. **HITL `input-required` Round-Trip (`fsm.hitl_roundtrip`)**
   Optional probe (`--hitl-probe` or when a HITL skill is advertised) that triggers an `input-required` pause and verifies resumption via `tasks/send` using the same `taskId` and `sessionId`.
9. **Information Disclosure Guard (`security.redaction`)**
   Confirms error responses do not expose raw stack traces, `Bearer` credentials, or internal environment secrets.

## SSRF Protection

The conformance runner resolves target hostnames before making outbound HTTP requests. Loopback (`127.0.0.0/8`, `::1`), link-local (`169.254.0.0/16`), and private RFC1918 ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) are blocked by default. In local CLI runs, pass `--allow-private` to audit a local `http://127.0.0.1:8090` gateway.
