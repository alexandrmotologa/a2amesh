import { createHash, createPublicKey } from "node:crypto";
import { NextResponse } from "next/server";
import { canonicalJson, verifyAgentCardSignature } from "@a2amesh/auth";
import { AgentCardSchema } from "@a2amesh/protocol";
import { z } from "zod";
import { getWebSigningConfig } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VerifyCardSchema = z.object({
  card: z.unknown(),
  compactJws: z.string().optional(),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = VerifyCardSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "AgentCard payload is required" }, { status: 400 });
  }

  const cardParsed = AgentCardSchema.safeParse(parsed.data.card);
  if (!cardParsed.success) {
    return NextResponse.json(
      { valid: false, reason: "Invalid AgentCard schema", details: cardParsed.error.flatten() },
      { status: 400 }
    );
  }

  const { secret, privateKeyPem } = getWebSigningConfig();
  const publicKeyPem = privateKeyPem
    ? createPublicKey(privateKeyPem).export({ type: "spki", format: "pem" }).toString()
    : undefined;

  const result = verifyAgentCardSignature(cardParsed.data, {
    secret,
    publicKeyPem,
    compactJws: parsed.data.compactJws,
  });

  const unsignedCopy = { ...cardParsed.data };
  delete unsignedCopy.signatures;
  const canonicalSha256 = createHash("sha256")
    .update(canonicalJson(unsignedCopy), "utf8")
    .digest("hex");

  return NextResponse.json({
    ...result,
    canonicalSha256,
  });
}
