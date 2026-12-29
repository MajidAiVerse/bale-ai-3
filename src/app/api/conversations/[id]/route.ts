import { NextRequest } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { conversations, messages } from "@/db/schema";
import { requireOwnerOrAdmin, requireUser } from "@/lib/auth";
import { json, withRoute, HttpError } from "@/lib/http";

export const runtime = "nodejs";

async function loadOwned(id: string) {
  const rows = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new HttpError(404, "گفتگو پیدا نشد.", "NOT_FOUND");
  await requireOwnerOrAdmin(row.userId);
  return row;
}

const patchSchema = z.object({ title: z.string().min(1).max(120) });

export const GET = withRoute(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const conversation = await loadOwned(id);
  return json({ conversation });
});

export const PATCH = withRoute(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await loadOwned(id);
  const parsed = patchSchema.parse((await req.json().catch(() => ({}))) ?? {});
  const updated = await db
    .update(conversations)
    .set({ title: parsed.title.trim(), updatedAt: new Date() })
    .where(eq(conversations.id, id))
    .returning();
  return json({ conversation: updated[0] });
});

/** DELETE → soft delete; removes messages from the caller's view immediately. */
export const DELETE = withRoute(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await loadOwned(id);
  await db
    .update(conversations)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(conversations.id, id));
  await db.delete(messages).where(eq(messages.conversationId, id));
  return json({ ok: true });
});
