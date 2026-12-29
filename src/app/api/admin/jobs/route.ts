import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { json, withRoute } from "@/lib/http";
import { pool } from "@/db";
import { jobStats, retryJob } from "@/modules/jobs/queue";
import { audit } from "@/modules/audit/log";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

/** GET /api/admin/jobs?status=DEAD&limit=50 */
export const GET = withRoute(async (req: NextRequest) => {
  await requireAdmin();
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 200);
  const params: unknown[] = [];
  let where = "";
  if (status && ["PENDING", "ACTIVE", "COMPLETED", "FAILED", "DEAD"].includes(status)) {
    where = "where status = $1";
    params.push(status);
  }
  params.push(limit);
  const rows = await pool.query(
    `select id, type, status, attempts, max_attempts as "maxAttempts",
            run_at as "runAt", last_error as "lastError",
            conversation_id as "conversationId", created_at as "createdAt", updated_at as "updatedAt"
     from job_records ${where}
     order by created_at desc limit $${params.length}`,
    params,
  );
  const outbox = await pool.query(
    `select id, status, attempts, last_error as "lastError", chat_id as "chatId",
            created_at as "createdAt", sent_at as "sentAt"
     from outbox_messages order by created_at desc limit 50`,
  );
  return json({ jobs: rows.rows, outbox: outbox.rows, stats: await jobStats() });
});

const retrySchema = z.object({ id: z.string().uuid() });

/** POST /api/admin/jobs {action:'retry', id} */
export const POST = withRoute(async (req: NextRequest) => {
  const admin = await requireAdmin();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "retry");
  if (action === "retry-all") {
    const res = await pool.query(
      `update job_records set status='PENDING', attempts=0, run_at=now(), last_error=null,
         locked_at=null, locked_by=null, updated_at=now()
       where status in ('DEAD','FAILED')`,
    );
    await audit({
      actorUserId: admin.id,
      actorEmail: admin.email,
      action: "jobs.retry_all",
      metadata: { count: res.rowCount ?? 0 },
    });
    return json({ ok: true, count: res.rowCount ?? 0 });
  }
  const parsed = retrySchema.parse({ id: body.id });
  const ok = await retryJob(parsed.id);
  await audit({
    actorUserId: admin.id,
    actorEmail: admin.email,
    action: "jobs.retry",
    targetType: "job",
    targetId: parsed.id,
  });
  logger.info("job_retry_requested", { jobId: parsed.id, ok });
  return json({ ok });
});
