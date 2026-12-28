import { NextRequest } from "next/server";
import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { conversations, messages } from "@/db/schema";
import { requireOwnerOrAdmin, requireUser } from "@/lib/auth";
import { json, withRoute, HttpError } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { getSettings } from "@/lib/settings";
import { orchestrator, userFacingAiError } from "@/modules/ai/orchestrator";
import { AiError } from "@/modules/ai/provider";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_INPUT = 8000;

async function loadOwned(id: string) {
  const rows = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id)))
    .limit(1);
  const row = rows[0];
  if (!row || row.deletedAt) throw new HttpError(404, "گفتگو پیدا نشد.", "NOT_FOUND");
  await requireOwnerOrAdmin(row.userId);
  return row;
}

/** GET /api/conversations/[id]/messages?limit=50&before=<messageId> */
export const GET = withRoute(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await loadOwned(id);
  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 100);
  const before = url.searchParams.get("before");

  const conditions = [eq(messages.conversationId, id)];
  if (before) conditions.push(lt(messages.createdAt, new Date(before)));

  const rows = await db
    .select()
    .from(messages)
    .where(and(...conditions))
    .orderBy(desc(messages.createdAt))
    .limit(limit);

  const items = rows.reverse();
  return json({
    messages: items,
    hasMore: rows.length === limit,
    nextCursor: items.length ? items[0].createdAt.toISOString() : null,
  });
});

const sendSchema = z.object({
  content: z.string().max(MAX_INPUT),
  stream: z.boolean().optional(),
  regenerate: z.boolean().optional(),
});

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** POST → send a message and receive the assistant reply (optionally streamed). */
export const POST = withRoute(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const conversation = await loadOwned(id);
  await requireOwnerOrAdmin(conversation.userId);

  const { app } = await getSettings();
  const rl = rateLimit(`chat:${user.id}`, app.chatRateLimit || 20, 60_000);
  if (!rl.ok)
    throw new HttpError(429, "تعداد پیام‌های شما زیاد است؛ لطفاً چند لحظه صبر کنید.", "RATE_LIMITED");

  const parsed = sendSchema.parse((await req.json().catch(() => ({}))) ?? {});

  const { ai } = await getSettings();
  if (!ai.configured) {
    throw new HttpError(
      503,
      "هوش مصنوعی هنوز تنظیم نشده است؛ لطفاً با مدیر سیستم تماس بگیرید.",
      "AI_NOT_CONFIGURED",
    );
  }

  let content = (parsed.content ?? "").trim();
  let userMessage: Array<typeof messages.$inferSelect>;

  if (parsed.regenerate) {
    // Retrying a failed answer must not duplicate the user's message.
    const lastIn = await db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversation.id), eq(messages.direction, "in")))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (!lastIn.length) throw new HttpError(400, "پیامی برای تلاش مجدد وجود ندارد.", "EMPTY");
    content = lastIn[0].content;
    userMessage = [lastIn[0]];
  } else {
    if (!content) throw new HttpError(400, "متن پیام خالی است.", "EMPTY");
    if ([...content].length > MAX_INPUT)
      throw new HttpError(413, "پیام بیش از حد طولانی است.", "TOO_LONG");
    userMessage = await db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        channel: "web",
        direction: "in",
        status: "RECEIVED",
        content,
      })
      .returning();
  }

  await db
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversation.id));

  const wantsStream =
    parsed.stream ?? (req.headers.get("accept")?.includes("text/event-stream") ?? false);

  if (!wantsStream) {
    try {
      const reply = await orchestrator.generateReply(conversation.id, content);
      const saved = await db
        .insert(messages)
        .values({
          conversationId: conversation.id,
          channel: "web",
          direction: "out",
          status: "SENT",
          content: reply,
        })
        .returning();
      return json({ userMessage: userMessage[0], reply: saved[0] });
    } catch (err) {
      const friendly = userFacingAiError(err);
      const failed = await db
        .insert(messages)
        .values({
          conversationId: conversation.id,
          channel: "web",
          direction: "out",
          status: "FAILED",
          content: friendly,
          error: String(err instanceof Error ? err.message : err).slice(0, 300),
        })
        .returning();
      logger.warn("web_reply_failed", { conversationId: conversation.id });
      return json({ userMessage: userMessage[0], reply: failed[0], error: friendly }, { status: 200 });
    }
  }

  // ---- streaming (SSE) -------------------------------------------------
  const encoder = new TextEncoder();
  const controller = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller2) {
      let full = "";
      const send = (event: string, data: unknown) =>
        controller2.enqueue(encoder.encode(sse(event, data)));
      send("user_message", userMessage[0]);
      send("status", { state: "PROCESSING" });
      try {
        for await (const chunk of orchestrator.streamReply(
          conversation.id,
          content,
          controller.signal,
        )) {
          full += chunk.delta;
          send("delta", { delta: chunk.delta });
        }
        const saved = await db
          .insert(messages)
          .values({
            conversationId: conversation.id,
            channel: "web",
            direction: "out",
            status: "SENT",
            content: full,
          })
          .returning();
        send("done", { reply: saved[0] });
      } catch (err) {
        const friendly = userFacingAiError(err);
        if (full.trim()) {
          await db
            .insert(messages)
            .values({
              conversationId: conversation.id,
              channel: "web",
              direction: "out",
              status: "SENT",
              content: full,
            })
            .catch(() => undefined);
        }
        const failed = await db
          .insert(messages)
          .values({
            conversationId: conversation.id,
            channel: "web",
            direction: "out",
            status: full.trim() ? "SENT" : "FAILED",
            content: full.trim() || friendly,
            error: String(err instanceof Error ? err.message : err).slice(0, 300),
          })
          .returning();
        send("error", { message: friendly, reply: failed[0] });
        logger.warn("web_stream_failed", {
          kind: err instanceof AiError ? err.kind : "unknown",
        });
      } finally {
        controller2.close();
      }
    },
    cancel() {
      controller.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
});
