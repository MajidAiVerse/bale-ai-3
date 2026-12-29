import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { json, withRoute } from "@/lib/http";
import { listAudit } from "@/modules/audit/log";

export const runtime = "nodejs";

/** GET /api/admin/audit?limit=100 */
export const GET = withRoute(async (req: NextRequest) => {
  await requireAdmin();
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 100);
  const entries = await listAudit(Number.isFinite(limit) ? limit : 100);
  return json({
    entries: entries.map((e) => ({
      id: e.id,
      actorEmail: e.actorEmail,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      requestId: e.requestId,
      metadata: e.metadata,
      createdAt: e.createdAt,
    })),
  });
});
