import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users, sessions } from "@/db/schema";
import { requireAdmin, hashPassword, userCount } from "@/lib/auth";
import { json, withRoute, HttpError } from "@/lib/http";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

/** GET /api/admin/users */
export const GET = withRoute(async () => {
  const admin = await requireAdmin();
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      disabled: users.disabled,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(desc(users.createdAt))
    .limit(200);
  return json({ users: rows, selfId: admin.id });
});

const createSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(120),
  password: z.string().min(10).max(200),
  role: z.enum(["ADMIN", "USER"]).optional(),
});

export const POST = withRoute(async (req: NextRequest) => {
  const admin = await requireAdmin();
  const parsed = createSchema.parse((await req.json().catch(() => ({}))) ?? {});
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, parsed.email.toLowerCase()))
    .limit(1);
  if (existing.length) throw new HttpError(409, "این ایمیل قبلاً ثبت شده است.", "EMAIL_TAKEN");
  const total = await userCount();
  if (total >= 100) throw new HttpError(409, "سقف تعداد کاربران رسیده است.", "LIMIT");
  const inserted = await db
    .insert(users)
    .values({
      name: parsed.name,
      email: parsed.email.toLowerCase(),
      passwordHash: await hashPassword(parsed.password),
      role: parsed.role ?? (total === 0 ? "ADMIN" : "USER"),
    })
    .returning({ id: users.id, name: users.name, email: users.email, role: users.role });
  logger.info("user_created", { actor: admin.id, userId: inserted[0].id });
  return json({ user: inserted[0] }, { status: 201 });
});

const patchSchema = z.object({
  id: z.string().uuid(),
  disabled: z.boolean().optional(),
  role: z.enum(["ADMIN", "USER"]).optional(),
  password: z.string().min(10).max(200).optional(),
});

export const PATCH = withRoute(async (req: NextRequest) => {
  const admin = await requireAdmin();
  const parsed = patchSchema.parse((await req.json().catch(() => ({}))) ?? {});
  if (parsed.id === admin.id && (parsed.disabled || parsed.role === "USER"))
    throw new HttpError(400, "نمی‌توانید دسترسی خودتان را محدود کنید.", "SELF_LOCKOUT");

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.disabled !== undefined) patch.disabled = parsed.disabled;
  if (parsed.role !== undefined) patch.role = parsed.role;
  if (parsed.password) patch.passwordHash = await hashPassword(parsed.password);

  const updated = await db
    .update(users)
    .set(patch)
    .where(eq(users.id, parsed.id))
    .returning({ id: users.id, name: users.name, email: users.email, role: users.role, disabled: users.disabled });
  if (!updated.length) throw new HttpError(404, "کاربر پیدا نشد.", "NOT_FOUND");
  if (parsed.disabled) await db.delete(sessions).where(eq(sessions.userId, parsed.id));
  logger.info("user_updated", { actor: admin.id, userId: parsed.id });
  return json({ user: updated[0] });
});

/** DELETE /api/admin/users?id=… → remove a user (admin) or self-service deletion. */
export const DELETE = withRoute(async (req: NextRequest) => {
  const actor = await requireAdmin();
  const id = new URL(req.url).searchParams.get("id") ?? actor.id;
  if (id !== actor.id && actor.role !== "ADMIN")
    throw new HttpError(403, "شما دسترسی لازم را ندارید.", "FORBIDDEN");
  const remaining = await userCount();
  if (id === actor.id && remaining <= 1)
    throw new HttpError(409, "آخرین مدیر را نمی‌توان حذف کرد.", "LAST_ADMIN");
  const deleted = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
  if (!deleted.length) throw new HttpError(404, "کاربر پیدا نشد.", "NOT_FOUND");
  logger.info("user_deleted", { actor: actor.id, userId: id });
  return json({ ok: true });
});
