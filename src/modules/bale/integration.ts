import { sql, and, eq } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  messages,
  outboxMessages,
} from "@/db/schema";
import { BaleApiError, BaleClient, describeBaleError, type BaleUpdate } from "@/modules/bale/client";
import { orchestrator, userFacingAiError } from "@/modules/ai/orchestrator";
import { splitMessage, BALE_MAX_MESSAGE_LENGTH } from "@/lib/split-text";
import { getSettings } from "@/lib/settings";
import { logger } from "@/lib/logger";
import { sha256 } from "@/lib/crypto";

/** Which bot instance an update belongs to (never the token itself). */
async function sourceKey(): Promise<string> {
  const { bale } = await getSettings(true);
  return bale.token ? sha256(bale.token).slice(0, 24) : "default";
}

export async function createBaleClient(): Promise<BaleClient | null> {
  const { bale } = await getSettings();
  if (!bale.token) return null;
  return new BaleClient({ token: bale.token });
}

export async function nextPollOffset(): Promise<number> {
  const source = await sourceKey();
  const res = await pool.query<{ max: string | null }>(
    `select max(update_id)::text as max from processed_updates where channel='bale' and source=$1`,
    [source],
  );
  const max = res.rows[0]?.max;
  return max ? Number(max) + 1 : 0;
}

import { bridgeConfigured, bridgeClient, BridgeRejected, BridgeChallengeAccepted } from "@/modules/bale/teammanager-bridge";
export interface InboundResult {
  accepted: boolean;
  conversationId?: string;
  messageId?: string;
  ignoredReason?: string;
}

/**
 * Acknowledge only after the dedupe record, conversation, message and job
 * commit together. A retried webhook can recover from any DB error.
 */
export async function ingestUpdate(update: BaleUpdate): Promise<InboundResult> {
  const source = await sourceKey();
  const client = await pool.connect();
  try {
    await client.query("begin");
    const fresh = await client.query(
      `insert into processed_updates (channel, source, update_id, payload_hash)
       values ('bale', $1, $2, $3) on conflict (channel, source, update_id) do nothing`,
      [source, update.update_id, sha256(JSON.stringify(update))],
    );
    if (!fresh.rowCount) {
      await client.query("commit");
      return { accepted: false, ignoredReason: "duplicate" };
    }
    const msg = update.message ?? update.edited_message;
    const chatId = msg?.chat?.id;
    if (!msg || typeof msg.text !== "string" || !msg.text.trim() || typeof chatId!=="number" || !Number.isSafeInteger(chatId)) {
      await client.query("commit");
      return { accepted: false, ignoredReason: "invalid_or_non_text" };
    }
    const teammanager = bridgeConfigured();
    if (teammanager && (msg.chat.type !== "private" || msg.from?.id !== chatId || msg.from?.is_bot === true || chatId <= 0 || !Number.isSafeInteger(update.update_id))) {
      await client.query("commit");
      return { accepted: false, ignoredReason: "bridge_private_identity_required" };
    }
    const content = msg.text.slice(0, 8000);
    const conv = await client.query<{ id: string }>(
      `insert into conversations (channel, external_key, title)
       values ('bale', $1, $2)
       on conflict (channel, external_key) do update set updated_at=now()
       returning id`,
      [`${source}:${chatId}`, content.slice(0, 40)],
    );
    const conversationId = conv.rows[0].id;
    const inserted = await client.query<{ id: string }>(
      `insert into messages (conversation_id, channel, direction, status, content, external_id)
       values ($1, 'bale', 'in', 'RECEIVED', $2, $3) returning id`,
      [conversationId, content, String(msg.message_id ?? update.update_id)],
    );
    const messageId = inserted.rows[0].id;
    await client.query(
      `insert into channel_identities (channel, external_user_id, chat_id, display_name, username, conversation_id, last_seen_at)
       values ('bale', $1, $2, $3, $4, $5, now())
       on conflict (channel, chat_id, external_user_id) do update
       set last_seen_at=now(), display_name=excluded.display_name,
           username=excluded.username, conversation_id=excluded.conversation_id`,
      [msg.from?.id ?? null, chatId, [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") || null,
        msg.from?.username ?? null, conversationId],
    );
    await client.query(
      `insert into job_records (type, payload, conversation_id)
       values ('bale.inbound', $1::jsonb, $2)`,
      [JSON.stringify({ conversationId, chatId, messageId, source, transport: teammanager ? "teammanager" : "native", userId:msg.from?.id, updateId:update.update_id, messageDate:msg.date }), conversationId],
    );
    await client.query("commit");
    return { accepted: true, conversationId, messageId };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** Rate limiter for outbound Bale messages — configurable, never hard-coded. */
let tokens = 0;
let lastRefill = Date.now();

async function takeToken(rate: number, burst: number): Promise<void> {
  const now = Date.now();
  const elapsed = (now - lastRefill) / 1000;
  tokens = Math.min(burst, tokens + elapsed * rate);
  lastRefill = now;
  if (tokens >= 1) {
    tokens -= 1;
    return;
  }
  const waitMs = Math.ceil(((1 - tokens) / Math.max(rate, 0.1)) * 1000);
  await new Promise((r) => setTimeout(r, Math.min(Math.max(waitMs, 50), 5000)));
  tokens = Math.max(0, tokens);
}

export interface OutboundResult {
  sent: number;
  failed: number;
}

/** Sends queued outbound text, splitting at 4096 code points without loss. */
export async function drainOutbox(limit = 20): Promise<OutboundResult> {
  const { bale, setup } = await getSettings(true);
  const client = bale.token ? new BaleClient({token:bale.token}) : null;
  const result: OutboundResult = { sent: 0, failed: 0 };
  if (!client || setup.status !== "READY") return result;

  const rows = await pool.query<{
    id: string;
    chat_id: string;
    content: string;
    attempts: number;
    external_key: string | null;
    bridge_payload: Record<string,unknown>|null;
  }>(
    `select o.id, o.chat_id::text as chat_id, o.content, o.attempts, c.external_key,
       (select j.payload from job_records j where j.conversation_id=o.conversation_id and 'reply:'||(j.payload->>'messageId')=o.dedupe_key limit 1) bridge_payload
     from outbox_messages o join conversations c on c.id=o.conversation_id
     where o.status in ('QUEUED','RETRYING') and o.chat_id is not null
     order by o.created_at asc limit $1`,
    [limit],
  );

  for (const row of rows.rows) {
    const chatId = Number(row.chat_id);
    if (!row.external_key?.startsWith(sha256(bale.token!).slice(0,24)+":")) {
      await pool.query("update outbox_messages set status='FAILED', last_error='bale_source_changed' where id=$1", [row.id]);
      result.failed += 1;
      continue;
    }
    let sentChunks = 0;
    try {
      const claim = await pool.query(`update outbox_messages set status='PROCESSING' where id=$1
        and status in ('QUEUED','RETRYING') returning id`, [row.id]);
      if (!claim.rowCount) continue;
      const chunks = splitMessage(row.content, BALE_MAX_MESSAGE_LENGTH);
      for (const chunk of chunks) {
        await takeToken(bale.sendRatePerSecond, bale.sendBurst);
        if(row.bridge_payload?.transport==="teammanager") {
          if(!bridgeConfigured())throw new BridgeRejected("bridge_configuration_changed");
          const q=row.bridge_payload;
          const receipt=await bridgeClient().read({source:String(q.source),chatId,userId:Number(q.userId),updateId:Number(q.updateId)},String(q.bridgeJobId||""));
          if(receipt.reply!==row.content)throw new BridgeRejected("bridge_reply_changed");
        } else if(bridgeConfigured())throw new BridgeRejected("bridge_legacy_outbound_requires_review");
        await client.sendMessage(chatId, chunk);
        sentChunks += 1;
      }
      await pool.query(
        `update outbox_messages set status='SENT', sent_at=now(), attempts=attempts+1,
           last_error=null where id=$1`,
        [row.id],
      );
      await pool.query("update messages set status='SENT' where provider_message_id=$1 and status='QUEUED'", [row.id]);
      result.sent += 1;
    } catch (err) {
      const attempts = row.attempts + 1;
      const dead = attempts >= bale.maxSendAttempts || sentChunks > 0 || !(err instanceof BaleApiError && err.kind === "rate_limit");
      await pool.query(
        `update outbox_messages set status=$2, attempts=$3, last_error=$4 where id=$1`,
        [row.id, dead ? "FAILED" : "RETRYING", attempts, describeBaleError(err).slice(0, 500)],
      );
      if (dead) await pool.query("update messages set status='FAILED' where provider_message_id=$1 and status='QUEUED'", [row.id]);
      result.failed += 1;
      logger.warn("outbox_send_failed", { outboxId: row.id, attempts, error: describeBaleError(err) });
    }
  }
  return result;
}

/** Full pipeline for one queued inbound Bale message. */
export async function processInboundMessage(payload: {
  conversationId: string;
  chatId: number;
  messageId: string;
  source: string;
  transport?: string; userId?:number; updateId?:number; messageDate?:number; jobRecordId?:string;
}): Promise<void> {
  const { bale, setup } = await getSettings(true);
  if (!bale.token || setup.status !== "READY" || payload.source !== sha256(bale.token).slice(0, 24)) {
    throw new Error("bale_source_changed_or_not_ready");
  }
  const client = new BaleClient({ token: bale.token });
  const dedupeKey = `reply:${payload.messageId}`;
  const existing = await db.select({ id: outboxMessages.id }).from(outboxMessages)
    .where(eq(outboxMessages.dedupeKey, dedupeKey)).limit(1);
  if (existing.length) return;
  const [userMessage] = await db.select().from(messages).where(and(
    eq(messages.id, payload.messageId),
    eq(messages.conversationId, payload.conversationId),
    eq(messages.channel, "bale"),
    eq(messages.direction, "in"),
  )).limit(1);
  if (!userMessage) throw new Error("bale_inbound_message_missing");
  await client.sendChatAction(payload.chatId, "typing").catch(() => undefined);
  let reply: string;
  let failed = false;
  let bridgeJobId:string|undefined;
  if(payload.transport==="teammanager") {
    if(!bridgeConfigured()||!payload.jobRecordId)throw new BridgeRejected("bridge_configuration_changed");
    let receipt;
    try{receipt=await bridgeClient().reply({source:payload.source,chatId:payload.chatId,userId:payload.userId??0,updateId:payload.updateId??-1,messageDate:payload.messageDate},userMessage.content);}
    catch(e){if(e instanceof BridgeChallengeAccepted)return;throw e;}
    bridgeJobId=receipt.jobId;reply=receipt.reply;failed=receipt.status==="failed";
  } else {
  if(bridgeConfigured())throw new BridgeRejected("bridge_legacy_job_requires_review");
  try {
    reply = await orchestrator.generateReply(payload.conversationId, userMessage.content, undefined, userMessage.createdAt);
  } catch (err) {
    failed = true;
    reply = userFacingAiError(err);
    logger.error("inbound_ai_failed", { error: reply });
  }
  }
  // No placeholder can reach the outbound sender; history and outbox commit together.
  await db.transaction(async (tx) => {
    const [out] = await tx.insert(outboxMessages).values({
      channel: "bale", conversationId: payload.conversationId, chatId: payload.chatId,
      content: reply, status: "QUEUED", dedupeKey,
    }).onConflictDoNothing({ target: outboxMessages.dedupeKey }).returning({ id: outboxMessages.id });
    if (!out) return;
    if(bridgeJobId) await tx.execute(sql`update job_records set payload=payload||jsonb_build_object('bridgeJobId',${bridgeJobId}::text) where id=${payload.jobRecordId}::uuid`);
    await tx.insert(messages).values({
      conversationId: payload.conversationId, channel: "bale", direction: "out",
      status: failed ? "FAILED" : "QUEUED", content: reply, providerMessageId: out.id,
    });
  });
}
