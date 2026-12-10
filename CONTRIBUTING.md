# Contributing to a2amesh

Thank you for your interest in contributing to `a2amesh`.

## Workspace Layout

- `packages/protocol`: Canonical Zod schemas, JSON-RPC 2.0 types, deterministic task FSM, BM25 skill router, and task stores
- `packages/auth`: Ed25519/HMAC-SHA256 JWS card signing, capability token broker, webhook signatures, and trace redaction
- `packages/bridge`: Bidirectional MCP (`stdio` and Streamable HTTP) and `n8n` webhook adapters plus federated peer routing
- `packages/conformance`: Automated A2A protocol compliance and security verification suite
- `apps/gateway`: CLI binary (`a2amesh serve`, `a2amesh check`, `a2amesh keygen`, `a2amesh sign`, `a2amesh verify`, `a2amesh route`)
- `apps/web`: Next.js App Router live A2A serverless endpoints and protocol workbench

## Local Development

```bash
npm install
npm run build
npm test
```

## Pull Request Guidelines

1. Keep code, comments, identifiers, and commit messages in English.
2. Add or update unit tests in `tests/` when changing protocol schemas, FSM rules, cryptography, or bridge adapters.
3. Run `npm run typecheck` and `npm test` before submitting a pull request.
