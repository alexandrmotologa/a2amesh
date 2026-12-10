import { NextResponse } from "next/server";
import { CORS_HEADERS, getFederationHub, resolveRequestOrigin } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: Request) {
  const hub = getFederationHub();
  const origin = resolveRequestOrigin(request);
  const { card, compactJws } = await hub.buildSignedAgentCard(origin);

  return NextResponse.json(card, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Cache-Control": "public, max-age=60",
      ...(compactJws ? { "X-A2A-Signature": compactJws } : {}),
    },
  });
}
