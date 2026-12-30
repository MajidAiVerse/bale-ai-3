import { pool } from "@/db";
import type { JobRecord } from "@/db/schema";
import { logger } from "@/lib/logger";

/**
 * Durable job queue backed by PostgreSQL (FOR UPDATE SKIP LOCKED).
 * Jobs survive restarts, are retried with exponential backoff + jitter and are
 * visible in the admin "failed jobs" screen. Redis Pub/Sub is used on top of
 * this for instant settings invalidation (see src/lib/redis.ts).
 */
export type JobRow = Omit<JobRecord, "createdAt" | "updatedAt" | "runAt" | "lockedAt"> & {
  runAt: Date;
  lockedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export interface EnqueueOptions {
  maxAttempts?: number;
  delayMs?: number;
  conversationId?: string;
}

export async function enqueue(
  type: string,
  payload: Record<string, unknown>,
  opts: EnqueueOptions = {},
): Promise<string | null> {
  const res = await pool.query<{ id: string }>(
    `insert into job_records (type, payload, max_attempts, run_at, conversation_id)
     values ($1, $2::jsonb, $3, now() + make_interval(secs => $4), $5)
     returning id`,
    [
      type,
      JSON.stringify(payload),
      opts.maxAttempts ?? 5,
      Math.floor((opts.delayMs ?? 0) / 1000),
      opts.conversationId ?? null,
    ],
  );
  logger.info("job_enqueued", { type, jobId: res.rows[0]?.id });
  return res.rows[0]?.id ?? null;
}

export async function claimNext(workerId: string): Promise<JobRow | null> {
  const res = await pool.query<JobRow>(
    `update job_records set
        status = 'ACTIVE',
        locked_at = now(),
        locked_by = $1,
        attempts = attempts + 1,
        updated_at = now()
      where id = (
        select id from job_records
        where status = 'PENDING' and run_at <= now()
        order by run_at asc
        limit 1
        for update skip locked
      )
      returning id, type, payload, status, attempts, max_attempts as "maxAttempts",
        run_at as "runAt", locked_at as "lockedAt", locked_by as "lockedBy",
        last_error as "lastError", conversation_id as "conversationId",
        created_at as "createdAt", updated_at as "updatedAt"`,
    [workerId],
  );
  return res.rows[0] ?? null;
}

function backoffSeconds(attempt: number): number {
  return Math.min(60 * 2 ** Math.max(0, attempt - 1), 900) + Math.floor(Math.random() * 5);
}

export async function completeJob(id: string): Promise<void> {
  await pool.query(
    `update job_records set status = 'COMPLETED', last_error = null, locked_at = null,
       locked_by = null, updated_at = now() where id = $1`,
    [id],
  );
}

export async function failJob(job: JobRow, error: string): Promise<void> {
  const safe = error.slice(0, 1000);
  if (job.attempts >= job.maxAttempts) {
    await pool.query(
      `update job_records set status = 'DEAD', last_error = $2, locked_at = null,
         locked_by = null, updated_at = now() where id = $1`,
      [job.id, safe],
    );
    logger.warn("job_dead", { jobId: job.id, type: job.type, attempts: job.attempts });
    return;
  }
  await pool.query(
    `update job_records set status = 'PENDING', last_error = $2,
       run_at = now() + make_interval(secs => $3), locked_at = null, locked_by = null,
       updated_at = now() where id = $1`,
    [job.id, safe, backoffSeconds(job.attempts)],
  );
  logger.warn("job_retry_scheduled", { jobId: job.id, type: job.type, attempt: job.attempts });
}

/** Re-queues jobs an admin flagged as failed. */
export async function retryJob(id: string): Promise<boolean> {
  const res = await pool.query<{ id: string }>(
    `update job_records set status = 'PENDING', attempts = 0, run_at = now(),
       last_error = null, locked_at = null, locked_by = null, updated_at = now()
     where id = $1 and status in ('DEAD','FAILED','PENDING') returning id`,
    [id],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Recovers jobs left ACTIVE by a crashed worker. */
export async function reclaimStaleJobs(olderThanMs = 600000): Promise<number> {
  const res = await pool.query(
    `update job_records set status = case when attempts >= max_attempts then 'DEAD' else 'PENDING' end, locked_at = null, locked_by = null,
       updated_at = now()
     where status = 'ACTIVE' and locked_at < now() - make_interval(secs => $1)`,
    [Math.floor(olderThanMs / 1000)],
  );
  return res.rowCount ?? 0;
}

export async function jobStats(): Promise<Record<string, number>> {
  const res = await pool.query<{ status: string; count: string }>(
    `select status, count(*)::text as count from job_records group by status`,
  );
  const out: Record<string, number> = {
    PENDING: 0,
    ACTIVE: 0,
    COMPLETED: 0,
    FAILED: 0,
    DEAD: 0,
  };
  for (const row of res.rows) out[row.status] = Number(row.count);
  return out;
}

/** A queued TeamManager turn is not a failed attempt; retain original job and identity. */
export async function deferBridgeJob(job:JobRow):Promise<void>{
  if(Date.now()-new Date(job.createdAt).getTime()>24*3600*1000){await failJob({...job,attempts:job.maxAttempts},"bridge_reply_expired_review");return;}
  await pool.query("update job_records set status='PENDING', attempts=greatest(0,attempts-1), run_at=now()+interval '10 seconds', locked_at=null, locked_by=null, updated_at=now() where id=$1 and status='ACTIVE' and locked_by=$2",[job.id,job.lockedBy]);
}
