/**
 * Worker process — runs separately from the Next.js web process.
 *
 *   • drains the durable PostgreSQL job queue (retries + backoff included)
 *   • drains the outbound Bale outbox with rate limiting and 4096 splitting
 *   • optionally long-polls getUpdates when the admin chose "polling" mode
 *   • writes a heartbeat so the health screen can show Worker: Healthy
 *
 * Run with: npm run worker   (tsx src/worker.ts)
 */
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { workerHeartbeats } from "@/db/schema";
import {
  claimNext,
  completeJob,
  failJob,
  deferBridgeJob,
  reclaimStaleJobs,
  type JobRow,
} from "@/modules/jobs/queue";
import {
  createBaleClient,
  drainOutbox,
  ingestUpdate,
  nextPollOffset,
  processInboundMessage,
} from "@/modules/bale/integration";
import { BridgePending, BridgeRejected } from "@/modules/bale/teammanager-bridge";
import { orchestrator } from "@/modules/ai/orchestrator";
import { getSettings, invalidateSettings } from "@/lib/settings";
import { getRedis, SETTINGS_CHANNEL } from "@/lib/redis";
import { logger } from "@/lib/logger";

const WORKER_ID = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
const POLL_TIMEOUT_SECONDS = 25;

async function ensureHeartbeat(): Promise<void> {
  await db
    .insert(workerHeartbeats)
    .values({ id: 1, lastBeatAt: new Date(), mode: "queue", pid: process.pid })
    .onConflictDoNothing();
}

async function beat(mode: "queue" | "polling"): Promise<void> {
  await ensureHeartbeat();
  await db
    .update(workerHeartbeats)
    .set({ lastBeatAt: new Date(), mode, pid: process.pid })
    .where(eq(workerHeartbeats.id, 1));
}

async function handleJob(job: JobRow): Promise<void> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  switch (job.type) {
    case "bale.inbound": {
      await processInboundMessage({
        conversationId: String(payload.conversationId ?? ""),
        chatId: Number(payload.chatId ?? 0),
        messageId: String(payload.messageId ?? ""),
        source: String(payload.source ?? ""),
        transport: String(payload.transport ?? ""),userId:Number(payload.userId),updateId:Number(payload.updateId),messageDate:Number(payload.messageDate),jobRecordId:job.id,
      });
      return;
    }
    case "bale.outbox":
      await drainOutbox();
      return;
    case "web.retry": {
      // Retry a failed web chat answer (message id is provided by the UI).
      const messageId = String(payload.messageId ?? "");
      const conversationId = String(payload.conversationId ?? "");
      if (!messageId || !conversationId) return;
      const reply = await orchestrator.generateReply(conversationId, String(payload.prompt ?? ""));
      await db
        .update(workerHeartbeats)
        .set({ lastBeatAt: new Date() })
        .where(eq(workerHeartbeats.id, 1));
      logger.info("web_retry_completed", { messageId });
      void reply;
      return;
    }
    default:
      logger.warn("unknown_job_type", { type: job.type });
  }
}

async function longPollOnce(): Promise<void> {
  const { bale, setup } = await getSettings(true);
  if (setup.status !== "READY" || !bale.configured || bale.mode !== "polling") return;
  const client = await createBaleClient();
  if (!client) return;

  // The PostgreSQL worker lock also covers polling when Redis is unavailable.
  const offset = await nextPollOffset();
  const updates = await client.getUpdates({ offset, limit: 100, timeout: POLL_TIMEOUT_SECONDS });
  for (const update of updates ?? []) await ingestUpdate(update);
  await drainOutbox(10);
}

async function setupSettingsListener(): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    const sub = redis.duplicate();
    sub.on("error", () => undefined);
    await sub.subscribe(SETTINGS_CHANNEL);
    sub.on("message", () => {
      invalidateSettings();
      orchestrator.invalidate();
      logger.debug("worker_settings_invalidated");
    });
  } catch (err) {
    logger.warn("settings_listener_failed", { error: err });
  }
}

async function tick(): Promise<void> {
  await reclaimStaleJobs();
  let handled = 0;
  for (let i = 0; i < 5; i++) {
    const job = await claimNext(WORKER_ID);
    if (!job) break;
    try {
      await handleJob(job);
      await completeJob(job.id);
      handled += 1;
    } catch (err) {
      if(err instanceof BridgePending){await deferBridgeJob(job);continue;}
      if(err instanceof BridgeRejected){await failJob({...job,attempts:job.maxAttempts},err.message);continue;}
      const message = err instanceof Error ? err.message : String(err);
      await failJob(job, message);
      logger.error("job_failed", { jobId: job.id, type: job.type, error: message.slice(0, 300) });
    }
  }
  const { bale } = await getSettings();
  if (bale.configured) await drainOutbox(10);
  if (bale.mode === "polling") await longPollOnce();
  await beat(bale.mode === "polling" ? "polling" : "queue");
  if (handled > 0) logger.info("worker_tick", { handled });
}

async function main(): Promise<void> {
  logger.info("worker_started", { workerId: WORKER_ID, pid: process.pid });
  // One worker per database; a session lock survives Redis loss and is
  // automatically released when the process/database connection dies.
  const guard = await pool.connect();
  const lock = await guard.query<{ locked: boolean }>("select pg_try_advisory_lock(362941730) as locked");
  if (!lock.rows[0].locked) { guard.release(); throw new Error("worker_already_running"); }
  guard.on("error", () => process.exit(1));
  // An interrupted non-idempotent outbound send is ambiguous; surface for review.
  await pool.query("update outbox_messages set status='FAILED', last_error='interrupted_send_review' where status='PROCESSING'");
  await ensureHeartbeat();
  await setupSettingsListener();

  let running = true;
  const stop = () => {
    running = false;
    logger.info("worker_stopping", { workerId: WORKER_ID });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const timer = setInterval(() => {
    void getSettings().then(({bale}) => beat(bale.mode === "polling" ? "polling" : "queue")).catch(() => undefined);
  }, 10000);
  while (running) {
    try {
      await tick();
    } catch (err) {
      logger.error("worker_tick_error", { error: err });
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  clearInterval(timer);
  guard.release();
  await pool.end().catch(() => undefined);
  process.exit(0);
}

main().catch((err) => {
  logger.error("worker_crashed", { error: err });
  process.exit(1);
});
