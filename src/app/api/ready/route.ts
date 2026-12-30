import { bridgeConfigured, bridgeHealth } from "@/modules/bale/teammanager-bridge";
import { NextRequest } from "next/server";
import { pool } from "@/db";
import { getSettings } from "@/lib/settings";
import { orchestrator } from "@/modules/ai/orchestrator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Readiness: only READY when the database answers, the AI engine is
 * configured and setup has been completed.
 */
export async function GET(_req: NextRequest): Promise<Response> {
  const reasons: string[] = [];
  try {
    await pool.query("select 1");
  } catch {
    reasons.push("database");
  }
  try {
    const s = await getSettings();
    const bridgeMode=bridgeConfigured();
    if(bridgeMode){if(!(await bridgeHealth(true)))reasons.push("teammanager_bridge_unavailable");}
    else if (!s.ai.configured) reasons.push("ai_not_configured");
    if (!s.bale.configured) reasons.push("bale_not_configured");
    const beat = await pool.query("select 1 from worker_heartbeats where id=1 and last_beat_at > now() - interval '45 seconds'");
    if (!beat.rowCount) reasons.push("worker_unavailable");
    if (s.setup.status !== "READY") reasons.push(`setup_${s.setup.status.toLowerCase()}`);
    if (!bridgeMode && !(await orchestrator.isConfigured())) reasons.push("orchestrator");
  } catch {
    reasons.push("settings");
  }
  const ready = reasons.length === 0;
  return Response.json(
    { ready, reasons, timestamp: new Date().toISOString() },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
