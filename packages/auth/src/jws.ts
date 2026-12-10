import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";
import type { AgentCard, AgentCardSignature } from "@a2amesh/protocol";

export type JwsAlgorithm = "EdDSA" | "HS256";

export interface GeneratedKeyPair {
  alg: "EdDSA";
  keyId: string;
  privateKeyPem: string;
  publicKeyPem: string;
}

export interface SignCardOptions {
  alg: JwsAlgorithm;
  privateKeyPem?: string;
  secret?: string;
  keyId?: string;
}

export interface VerifyCardOptions {
  publicKeyPem?: string;
  secret?: string;
  compactJws?: string;
}

export interface VerificationResult {
  valid: boolean;
  alg?: string;
  keyId?: string;
  reason?: string;
}

export function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64url");
}

export function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

/**
 * Deterministic JSON serialization with recursively sorted object keys.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(",")}}`;
}

export function generateEd25519KeyPair(): GeneratedKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const keyId = `ed25519-${createHash("sha256").update(publicKey).digest("hex").slice(0, 12)}`;
  return {
    alg: "EdDSA",
    keyId,
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
  };
}

export function generateHmacSecret(bytes = 32): string {
  return randomBytes(bytes).toString("hex");
}

function stripSignatures(card: AgentCard): Omit<AgentCard, "signatures"> {
  const clone = { ...card };
  delete clone.signatures;
  return clone;
}

function computeSignature(
  signingInput: string,
  alg: JwsAlgorithm,
  options: { privateKeyPem?: string; secret?: string }
): string {
  if (alg === "EdDSA") {
    if (!options.privateKeyPem) {
      throw new Error("privateKeyPem is required for EdDSA signing");
    }
    const key = createPrivateKey(options.privateKeyPem);
    const sig = cryptoSign(null, Buffer.from(signingInput, "utf8"), key);
    return base64UrlEncode(sig);
  }

  if (!options.secret) {
    throw new Error("secret is required for HS256 signing");
  }
  const hmac = createHmac("sha256", options.secret).update(signingInput, "utf8").digest();
  return base64UrlEncode(hmac);
}

function verifyRawSignature(
  signingInput: string,
  signatureB64: string,
  alg: string,
  options: { publicKeyPem?: string; secret?: string }
): VerificationResult {
  if (alg === "EdDSA") {
    if (!options.publicKeyPem) {
      return { valid: false, alg, reason: "Missing Ed25519 public key for verification" };
    }
    try {
      const key = createPublicKey(options.publicKeyPem);
      const ok = cryptoVerify(
        null,
        Buffer.from(signingInput, "utf8"),
        key,
        base64UrlDecode(signatureB64)
      );
      return ok ? { valid: true, alg } : { valid: false, alg, reason: "Ed25519 signature mismatch" };
    } catch (error) {
      return {
        valid: false,
        alg,
        reason: error instanceof Error ? error.message : "Invalid Ed25519 key or signature",
      };
    }
  }

  if (alg === "HS256") {
    if (!options.secret) {
      return { valid: false, alg, reason: "Missing HMAC secret for verification" };
    }
    const expected = createHmac("sha256", options.secret).update(signingInput, "utf8").digest();
    const provided = base64UrlDecode(signatureB64);
    if (expected.length !== provided.length) {
      return { valid: false, alg, reason: "HMAC signature length mismatch" };
    }
    const ok = timingSafeEqual(expected, provided);
    return ok ? { valid: true, alg } : { valid: false, alg, reason: "HMAC signature mismatch" };
  }

  return { valid: false, alg, reason: `Unsupported JWS algorithm: ${alg}` };
}

export function signAgentCard(
  card: AgentCard,
  options: SignCardOptions
): { card: AgentCard; compactJws: string } {
  const kid =
    options.keyId ??
    (options.alg === "EdDSA" && options.privateKeyPem
      ? `ed25519-${createHash("sha256")
          .update(createPublicKey(options.privateKeyPem).export({ type: "spki", format: "pem" }))
          .digest("hex")
          .slice(0, 12)}`
      : "hmac-default");

  const header = {
    alg: options.alg,
    typ: "a2a-agent-card+jws",
    kid,
    iat: Math.floor(Date.now() / 1000),
  };

  const protectedB64 = base64UrlEncode(canonicalJson(header));
  const payloadB64 = base64UrlEncode(canonicalJson(stripSignatures(card)));
  const signingInput = `${protectedB64}.${payloadB64}`;
  const signatureB64 = computeSignature(signingInput, options.alg, options);

  const entry: AgentCardSignature = {
    protected: protectedB64,
    signature: signatureB64,
    header: { kid, alg: options.alg },
  };

  return {
    card: {
      ...stripSignatures(card),
      signatures: [entry],
    },
    compactJws: `${signingInput}.${signatureB64}`,
  };
}

export function verifyAgentCardSignature(
  card: AgentCard,
  options: VerifyCardOptions
): VerificationResult {
  const payloadB64 = base64UrlEncode(canonicalJson(stripSignatures(card)));

  if (options.compactJws) {
    const parts = options.compactJws.split(".");
    if (parts.length !== 3) {
      return { valid: false, reason: "Malformed compact JWS token" };
    }
    const [protectedB64, tokenPayloadB64, signatureB64] = parts;
    if (tokenPayloadB64 !== payloadB64) {
      return { valid: false, reason: "Compact JWS payload does not match AgentCard body" };
    }
    let header: { alg?: string; kid?: string };
    try {
      header = JSON.parse(base64UrlDecode(protectedB64).toString("utf8")) as {
        alg?: string;
        kid?: string;
      };
    } catch {
      return { valid: false, reason: "Malformed JWS protected header" };
    }
    const result = verifyRawSignature(
      `${protectedB64}.${payloadB64}`,
      signatureB64,
      header.alg ?? "",
      options
    );
    return { ...result, keyId: header.kid };
  }

  const signatures = card.signatures ?? [];
  if (signatures.length === 0) {
    return { valid: false, reason: "AgentCard contains no JWS signatures" };
  }

  for (const sig of signatures) {
    let header: { alg?: string; kid?: string };
    try {
      header = JSON.parse(base64UrlDecode(sig.protected).toString("utf8")) as {
        alg?: string;
        kid?: string;
      };
    } catch {
      continue;
    }

    const result = verifyRawSignature(
      `${sig.protected}.${payloadB64}`,
      sig.signature,
      header.alg ?? "",
      options
    );
    if (result.valid) {
      return { ...result, keyId: header.kid };
    }
  }

  return { valid: false, reason: "No matching valid signature found on AgentCard" };
}
