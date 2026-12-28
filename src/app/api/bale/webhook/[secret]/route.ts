import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { setupState } from "@/db/schema";
import { safeEqual, sha256 } from "@/lib/crypto";
import { rateLimit } from "@/lib/ratelimit";
import { getSettings } from "@/lib/settings";
import { logger } from "@/lib/logger";
import { ingestUpdate } from "@/modules/bale/integration";
import type { BaleUpdate } from "@/modules/bale/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Inbound Bale webhook.
 *
 * • path contains an unpredictable 256-bit secret — no token in the URL
 * • only the SHA-256 hash of the secret is stored
 * • an unknown/incorrect secret is answered with 404 (indistinguishable)
 * • the handler validates, deduplicates, persists and enqueues, then replies
 *   fast — the model call happens in the worker, never in this request
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ secret: string }> },
): Promise<Response> {
  const { secret } = await ctx.params;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

  const rl = rateLimit(`webhook:${ip}`, 300, 60_000);
  if (!rl.ok) return new Response("too many requests", { status: 429 });

  try {
    const rows = await db
      .select({ hash: setupState.webhookSecretHash })
      .from(setupState)
      .where(eq(setupState.id, 1))
      .limit(1);
    const stored = rows[0]?.hash;
    if (!stored || !stored.length || !safeEqual(sha256(secret), stored)) {
      // 404 on purpose: a wrong secret must not reveal that the route exists.
      return new Response("not found", { status: 404 });
    }
  } catch (err) {
    logger.error("webhook_storage_error", { error: err });
    return new Response("error", { status: 500 });
  }

  const { setup, bale } = await getSettings();
  if (setup.status !== "READY" || bale.mode !== "webhook" || !bale.configured) {
    return new Response("not found", { status: 404 });
  }

  let update: BaleUpdate;
  try {
    update = (await req.json()) as BaleUpdate;
  } catch {
    return new Response("bad request", { status: 400 });
  }
  if (!update || !Number.isSafeInteger(update.update_id)) {
    return new Response("bad request", { status: 400 });
  }

  try {
    await ingestUpdate(update);
    return new Response("ok", { status: 200 });
  } catch (err) {
    logger.error("webhook_processing_error", { error: err });
    // A DB failure must be retried, not acknowledged as delivered.
    return new Response("retry", { status: 503 });
  }
}

export async function GET(): Promise<Response> {
  return new Response("not found", { status: 404 });
}
