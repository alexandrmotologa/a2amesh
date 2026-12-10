# Vercel Deployment Guide

`apps/web` deploys both the interactive protocol workbench and real serverless A2A endpoints on Vercel.

## Endpoints

- `GET /.well-known/agent.json`: Returns the signed `AgentCard` JSON with CORS headers and `X-A2A-Signature`.
- `POST /api/a2a` (and rewrite `/a2a`): Handles JSON-RPC 2.0 `tasks/send`, `tasks/sendSubscribe` (SSE), `tasks/get`, `tasks/cancel`, and `tasks/pushNotification/set`.
- `POST /api/validate`: Runs the conformance suite against a pasted `AgentCard` JSON or public A2A URL.
- `POST /api/route-score`: Computes `RouteScore` (BM25 + TagOverlap - ScopePenalty) for any natural-language query.

## Environment Variables

Configure these variables in the Vercel project settings (sensible ephemeral defaults are generated if omitted in preview, though setting a persistent secret is recommended for multi-instance JWS signing and continuation tokens):

- `A2AMESH_SIGNING_SECRET`: Shared HMAC-SHA256 secret used for JWS card signing and stateless HITL continuation tokens.
- `A2AMESH_ED25519_PRIVATE_KEY` (optional): PKCS8 PEM private key for asymmetric Ed25519 `AgentCard` JWS signatures.
- `A2AMESH_N8N_WEBHOOK_URL` (optional): External `n8n` webhook URL for live workflow delegation. When unset, the built-in `n8n` adapter executes the local vendor approval policy engine.
- `NEXT_PUBLIC_APP_URL` (optional): Canonical public URL reported inside the `AgentCard` `url` field.

## Quick Verification with `curl`

Fetch the signed `AgentCard`:

```bash
curl -sS https://a2amesh.vercel.app/.well-known/agent.json | jq .
```

Send a JSON-RPC `tasks/send` request that triggers an `input-required` HITL pause:

```bash
curl -sS -X POST https://a2amesh.vercel.app/api/a2a \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": "req-1",
    "method": "tasks/send",
    "params": {
      "id": "task-demo-101",
      "sessionId": "sess-demo-1",
      "message": {
        "role": "user",
        "parts": [
          {
            "type": "data",
            "data": {
              "skillId": "n8n-vendor-onboarding",
              "vendorName": "Nordic Cloud GmbH",
              "contractValueEur": 24500,
              "country": "DE"
            }
          }
        ]
      }
    }
  }' | jq .
```

Stream SSE events with `tasks/sendSubscribe`:

```bash
curl -N -X POST https://a2amesh.vercel.app/api/a2a \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": "req-sse-1",
    "method": "tasks/sendSubscribe",
    "params": {
      "id": "task-sse-101",
      "sessionId": "sess-demo-1",
      "message": {
        "role": "user",
        "parts": [{ "type": "text", "text": "Audit vendor Nordic Cloud GmbH for GDPR and sanctions compliance" }]
      }
    }
  }'
```
