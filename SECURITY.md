# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in `a2amesh`, please open a private security advisory on GitHub or contact the maintainer directly via GitHub before disclosing it publicly.

Include:
- The affected package or endpoint (`packages/auth`, `packages/conformance`, `apps/gateway`, or `apps/web`)
- Steps to reproduce the issue
- Impact assessment (for example signature bypass, SSRF filter bypass, or token leakage)

## Security Guarantees

`a2amesh` enforces the following controls by design:
- `AgentCard` integrity verification via Ed25519 or HMAC-SHA256 compact JWS signatures
- Short-lived scoped capability tokens bound to caller agent IDs
- Automatic redaction of `Bearer` tokens, API keys, and sensitive identifiers in persisted task traces
- SSRF blocking for loopback, link-local, and RFC1918 addresses in the conformance validator unless `--allow-private` is explicitly passed in CLI mode
- Constant-time signature comparisons (`crypto.timingSafeEqual`) for HMAC verification
