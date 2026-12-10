import { NextResponse } from "next/server";
import { buildFederationConfigTemplate } from "@a2amesh/bridge";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ConfigExportSchema = z.object({
  agentName: z.string().optional(),
  baseUrl: z.string().optional(),
  mcpId: z.string().optional(),
  mcpCommand: z.string().optional(),
  mcpUrl: z.string().optional(),
  n8nId: z.string().optional(),
  n8nWebhookUrl: z.string().optional(),
  approvalThresholdEur: z.number().optional(),
  signingAlg: z.enum(["HS256", "EdDSA"]).optional(),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ConfigExportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid config parameters" }, { status: 400 });
  }

  const config = buildFederationConfigTemplate(parsed.data);
  return NextResponse.json({
    config,
    cliCommands: {
      serve: "a2amesh serve --config a2amesh.config.json --port 8090",
      check: "a2amesh check http://127.0.0.1:8090 --allow-private --strict --hitl-probe",
    },
  });
}
