import { NextRequest } from "next/server";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { conversations, messages } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { json, withRoute, HttpError } from "@/lib/http";

export const runtime = "nodejs";

/** GET /api/conversations → the caller's own conversations (web channel). */
export const GET = withRoute(async () => {
  const user = await requireUser();
  const rows = await db
    .select({
      id: conversations.id,
      title: conversations.title,
      channel: conversations.channel,
      updatedAt: conversations.updatedAt,
      createdAt: conversations.createdAt,
      lastMessage: sql<string | null>`(
        select m.content from messages m
        where m.conversation_id = ${conversations.id}
        order by m.created_at desc limit 1
      )`,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.userId, user.id),
        eq(conversations.channel, "web"),
        isNull(conversations.deletedAt),
      ),
    )
    .orderBy(desc(conversations.updatedAt))
    .limit(100);
  return json({ conversations: rows });
});

const createSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  content: z.string().min(1).max(8000).optional(),
});

/** POST /api/conversations → create a new web conversation. */
export const POST = withRoute(async (req: NextRequest) => {
  const user = await requireUser();
  const parsed = createSchema.parse((await req.json().catch(() => ({}))) ?? {});
  const inserted = await db
    .insert(conversations)
    .values({
      userId: user.id,
      channel: "web",
      title: parsed.title?.trim() || "گفتگوی تازه",
    })
    .returning();
  return json({ conversation: inserted[0] }, { status: 201 });
});
