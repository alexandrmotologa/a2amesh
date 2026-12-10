import { NextResponse } from "next/server";
import { runConformanceSuite, validateAgentCardDocument } from "@a2amesh/conformance";
import { z } from "zod";
import { resolveRequestOrigin } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ValidateRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("url"),
    url: z.string().url(),
    strict: z.boolean().optional(),
    hitlProbe: z.boolean().optional(),
  }),
  z.object({
    mode: z.literal("card"),
    cardJson: z.string().min(2),
    strict: z.boolean().optional(),
  }),
]);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ValidateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation request must specify mode='url' or mode='card'" },
      { status: 400 }
    );
  }

  if (parsed.data.mode === "card") {
    let rawCard: unknown;
    try {
      rawCard = JSON.parse(parsed.data.cardJson);
    } catch {
      return NextResponse.json({ error: "AgentCard JSON is malformed" }, { status: 400 });
    }
    const report = validateAgentCardDocument(rawCard, {
      strict: parsed.data.strict,
    });
    return NextResponse.json(report);
  }

  const reqOrigin = resolveRequestOrigin(request);
  let isSameOrigin = false;
  try {
    isSameOrigin = new URL(parsed.data.url).origin === new URL(reqOrigin).origin;
  } catch {
    isSameOrigin = false;
  }

  const signingSecret =
    process.env.A2AMESH_SIGNING_SECRET ?? "a2amesh-vercel-demo-signing-secret-2026";

  const report = await runConformanceSuite({
    targetUrl: parsed.data.url,
    allowPrivate: isSameOrigin,
    strict: parsed.data.strict,
    hitlProbe: parsed.data.hitlProbe,
    ...(isSameOrigin ? { jwsSecret: signingSecret } : {}),
  });

  return NextResponse.json(report);
}
