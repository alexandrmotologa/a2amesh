import { describe, expect, it } from "vitest";
import {
  generateEd25519KeyPair,
  generateHmacSecret,
  issueCapabilityToken,
  issueContinuationToken,
  redactObject,
  signAgentCard,
  signWebhookPayload,
  verifyAgentCardSignature,
  verifyCapabilityToken,
  verifyContinuationToken,
  verifyWebhookSignature,
} from "@a2amesh/auth";
import type { AgentCard } from "@a2amesh/protocol";

const SAMPLE_CARD: AgentCard = {
  name: "a2amesh Test Gateway",
  description: "Test AgentCard",
  url: "https://a2amesh.vercel.app/api/a2a",
  version: "0.1.0",
  capabilities: {
    streaming: true,
    pushNotifications: true,
    stateTransitionHistory: true,
  },
  defaultInputModes: ["text/plain", "application/json"],
  defaultOutputModes: ["text/plain", "application/json"],
  skills: [
    {
      id: "mcp:compliance:validate_vat_format",
      name: "VAT Format Validator",
      description: "Checks EU VAT format",
      tags: ["vat"],
    },
  ],
};

describe("JWS AgentCard Signing", () => {
  it("signs and verifies using Ed25519 (EdDSA) and detects tampering", () => {
    const keys = generateEd25519KeyPair();
    const { card, compactJws } = signAgentCard(SAMPLE_CARD, {
      alg: "EdDSA",
      privateKeyPem: keys.privateKeyPem,
      keyId: keys.keyId,
    });

    const verified = verifyAgentCardSignature(card, {
      publicKeyPem: keys.publicKeyPem,
      compactJws,
    });
    expect(verified.valid).toBe(true);
    expect(verified.alg).toBe("EdDSA");

    const tampered: AgentCard = { ...card, version: "9.9.9" };
    const tamperedResult = verifyAgentCardSignature(tampered, {
      publicKeyPem: keys.publicKeyPem,
    });
    expect(tamperedResult.valid).toBe(false);
  });

  it("signs and verifies using HMAC-SHA256 (HS256)", () => {
    const secret = generateHmacSecret();
    const { card, compactJws } = signAgentCard(SAMPLE_CARD, {
      alg: "HS256",
      secret,
      keyId: "hmac-test",
    });
    const verified = verifyAgentCardSignature(card, { secret, compactJws });
    expect(verified.valid).toBe(true);
    expect(verified.keyId).toBe("hmac-test");
  });
});

describe("Capability & Continuation Tokens", () => {
  it("issues and verifies scoped capability tokens and rejects expired ones", () => {
    const secret = generateHmacSecret();
    const token = issueCapabilityToken({
      sub: "agent-caller-1",
      scopes: ["mcp:compliance:read"],
      secret,
      ttlSeconds: 60,
    });

    const valid = verifyCapabilityToken(token, secret);
    expect(valid.valid).toBe(true);
    expect(valid.claims?.scopes).toEqual(["mcp:compliance:read"]);

    const expired = verifyCapabilityToken(token, secret, Math.floor(Date.now() / 1000) + 120);
    expect(expired.valid).toBe(false);
  });

  it("verifies stateless HITL continuation tokens", () => {
    const secret = generateHmacSecret();
    const token = issueContinuationToken(
      {
        taskId: "task-hitl-1",
        sessionId: "sess-1",
        skillId: "n8n:vendor-onboarding",
        pendingData: { vendorName: "Nordic Cloud GmbH", contractValueEur: 25000 },
        statusHistory: [{ state: "submitted", timestamp: new Date().toISOString() }],
        history: [{ role: "user", parts: [{ type: "text", text: "Onboard vendor" }] }],
      },
      secret
    );

    const check = verifyContinuationToken(token, secret);
    expect(check.valid).toBe(true);
    expect(check.payload?.taskId).toBe("task-hitl-1");
  });
});

describe("Webhook Signatures & Redaction", () => {
  it("verifies HMAC webhook signatures and redacts secrets/PII", () => {
    const secret = "whsec_test_123";
    const body = JSON.stringify({ taskId: "t-1", status: "completed" });
    const header = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature(body, header, secret).valid).toBe(true);

    const sanitized = redactObject({
      authorization: "Bearer super_secret_token_123456",
      note: "Contact alice.doe@example.com with key sk-ant-1234567890abcdef",
    });
    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.note).toContain("[REDACTED_KEY]");
    expect(sanitized.note).not.toContain("alice.doe@example.com");
  });
});
