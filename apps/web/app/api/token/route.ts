import { NextResponse } from "next/server";
import { issueCapabilityToken } from "@a2amesh/auth";
import { z } from "zod";
import { getWebSigningConfig } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TokenRequestSchema = z.object({
  preset: z.enum(["full", "readonly", "expired"]),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = TokenRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Preset must be full, readonly, or expired" }, { status: 400 });
  }

  const { secret } = getWebSigningConfig();
  const preset = parsed.data.preset;

  const spec =
    preset === "full"
      ? { sub: "workbench-admin", scopes: ["*"], ttlSeconds: 900 }
      : preset === "readonly"
        ? { sub: "workbench-auditor", scopes: ["compliance:read"], ttlSeconds: 900 }
        : { sub: "workbench-expired", scopes: ["*"], ttlSeconds: -60 };

  const token = issueCapabilityToken({ ...spec, secret });

  return NextResponse.json({
    preset,
    token,
    sub: spec.sub,
    scopes: spec.scopes,
    ttlSeconds: spec.ttlSeconds,
  });
}
