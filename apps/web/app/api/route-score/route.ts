import { NextResponse } from "next/server";
import { SkillRouter } from "@a2amesh/protocol";
import { z } from "zod";
import { getFederationHub } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RouteScoreRequestSchema = z.object({
  query: z.string().min(1),
  callerScopes: z.array(z.string()).optional(),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = RouteScoreRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Query string is required" }, { status: 400 });
  }

  const hub = getFederationHub();
  const skills = await hub.discoverAllSkills();
  const router = new SkillRouter();
  const rankings = router.rank(parsed.data.query, skills, parsed.data.callerScopes);

  return NextResponse.json({
    query: parsed.data.query,
    totalSkills: skills.length,
    rankings,
  });
}
