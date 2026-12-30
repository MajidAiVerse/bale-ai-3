import { bridgeConfigured, bridgeHealth } from "@/modules/bale/teammanager-bridge";
import { NextRequest } from "next/server";
import { pool } from "@/db";
import { redisPing } from "@/lib/redis";
import { getSettings } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function workerBeat(): Promise<{ ok: boolean; ageSeconds: number | null; mode: string }> {
  try {
    const res = await pool.query<{ last_beat_at: Date; mode: string }>(
      "select last_beat_at, mode from worker_heartbeats where id = 1",
    );
    const row = res.rows[0];
    if (!row) return { ok: false, ageSeconds: null, mode: "—" };
    const age = Math.round((Date.now() - new Date(row.last_beat_at).getTime()) / 1000);
    return { ok: age <= 45, ageSeconds: age, mode: row.mode };
  } catch {
    return { ok: false, ageSeconds: null, mode: "—" };
  }
}

/**
 * Liveness + readiness of the whole system.
 * Returns 200 when the core dependencies answer, 503 otherwise.
 */
export async function GET(_req: NextRequest): Promise<Response> {
  const checks: Record<string, { ok: boolean; detail?: string }> = {};
  let dbOk = false;
  try {
    await pool.query("select 1");
    dbOk = true;
  } catch {
    dbOk = false;
  }
  checks.database = { ok: dbOk };

  const redisOk = await redisPing();
  checks.redis = {
    ok: redisOk,
    detail: process.env.REDIS_URL ? undefined : "not configured",
  };

  const worker = await workerBeat();
  checks.worker = { ok: worker.ok, detail: worker.mode };

  let settingsOk = false;
  try {
    const s = await getSettings();
    settingsOk = true;
    checks.ai = { ok: s.ai.configured, detail: s.ai.configured ? "configured" : "not configured" };
    checks.bale = { ok: s.bale.configured, detail: s.bale.configured ? "configured" : "not configured" };
    if(bridgeConfigured())checks.teammanager={ok:await bridgeHealth(),detail:"local transport only"};
    checks.setup = { ok: s.setup.status === "READY", detail: s.setup.status };
  } catch {
    checks.settings = { ok: false };
  }

  const ok = dbOk && settingsOk;
  return Response.json(
    {
      status: ok ? (worker.ok ? "healthy" : "degraded") : "unhealthy",
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks,
    },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
