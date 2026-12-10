import { NextResponse } from "next/server";
import { getFederationHub } from "../../../lib/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const hub = getFederationHub();
  const skills = await hub.discoverAllSkills();
  const recentTasks = await hub.store.list(15);
  return NextResponse.json({
    status: "ok",
    skillsCount: skills.length,
    skills,
    metrics: hub.getMetrics(),
    traces: hub.getTraces(25),
    recentTasks,
  });
}
