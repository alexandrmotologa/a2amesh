import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Message, TaskStatus } from "@a2amesh/protocol";
import { base64UrlDecode, base64UrlEncode, canonicalJson } from "./jws.js";

export const CapabilityClaimsSchema = z.object({
  sub: z.string().min(1),
  scopes: z.array(z.string().min(1)),
  iat: z.number().int(),
  exp: z.number().int(),
  jti: z.string().min(1),
});
export type CapabilityClaims = z.infer<typeof CapabilityClaimsSchema>;

export interface TokenVerificationResult {
  valid: boolean;
  claims?: CapabilityClaims;
  reason?: string;
}

export function issueCapabilityToken(options: {
  sub: string;
  scopes: string[];
  secret: string;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const claims: CapabilityClaims = {
    sub: options.sub,
    scopes: options.scopes,
    iat: now,
    exp: now + (options.ttlSeconds ?? 900),
    jti: randomUUID(),
  };

  const headerB64 = base64UrlEncode(canonicalJson({ alg: "HS256", typ: "a2a-cap+jwt" }));
  const payloadB64 = base64UrlEncode(canonicalJson(claims));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = base64UrlEncode(
    createHmac("sha256", options.secret).update(signingInput, "utf8").digest()
  );

  return `${signingInput}.${sigB64}`;
}

export function verifyCapabilityToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): TokenVerificationResult {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "Malformed capability token" };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expected = createHmac("sha256", secret).update(signingInput, "utf8").digest();
  const provided = base64UrlDecode(sigB64);

  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { valid: false, reason: "Capability token signature mismatch" };
  }

  let claims: CapabilityClaims;
  try {
    const raw = JSON.parse(base64UrlDecode(payloadB64).toString("utf8"));
    claims = CapabilityClaimsSchema.parse(raw);
  } catch (error) {
    return {
      valid: false,
      reason: error instanceof Error ? error.message : "Invalid capability claims",
    };
  }

  if (claims.exp < nowSeconds) {
    return { valid: false, reason: "Capability token expired" };
  }

  return { valid: true, claims };
}

export function hasRequiredScopes(
  grantedScopes: readonly string[],
  requiredScopes: readonly string[]
): boolean {
  if (requiredScopes.length === 0) {
    return true;
  }
  const set = new Set(grantedScopes);
  if (set.has("*")) {
    return true;
  }
  return requiredScopes.every((scope) => set.has(scope));
}

export interface ContinuationPayload {
  taskId: string;
  sessionId?: string;
  skillId: string;
  pendingData: Record<string, unknown>;
  statusHistory: TaskStatus[];
  history: Message[];
  exp: number;
}

/**
 * Signs a paused HITL task snapshot for stateless serverless resumption across Vercel instances.
 */
export function issueContinuationToken(
  payload: Omit<ContinuationPayload, "exp">,
  secret: string,
  ttlSeconds = 3600
): string {
  const envelope: ContinuationPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const bodyB64 = base64UrlEncode(canonicalJson(envelope));
  const sigB64 = base64UrlEncode(
    createHmac("sha256", secret).update(bodyB64, "utf8").digest()
  );
  return `${bodyB64}.${sigB64}`;
}

export function verifyContinuationToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): { valid: boolean; payload?: ContinuationPayload; reason?: string } {
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "Malformed continuation token" };
  }
  const [bodyB64, sigB64] = parts;
  const expected = createHmac("sha256", secret).update(bodyB64, "utf8").digest();
  const provided = base64UrlDecode(sigB64);

  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { valid: false, reason: "Continuation token signature mismatch" };
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(bodyB64).toString("utf8")) as ContinuationPayload;
    if (typeof parsed.exp !== "number" || parsed.exp < nowSeconds) {
      return { valid: false, reason: "Continuation token expired" };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: "Corrupted continuation token payload" };
  }
}
