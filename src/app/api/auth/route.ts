import { NextRequest } from "next/server";
import { z } from "zod";
import {
  assertLoginAllowed,
  createSession,
  currentUser,
  destroySession,
  findUserByEmail,
  hashPassword,
  requireAdmin,
  userCount,
} from "@/lib/auth";
import { json, withRoute, HttpError } from "@/lib/http";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { verifyPassword } from "@/lib/auth";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

const loginSchema = z.object({
  email: z.string().min(3).max(120),
  password: z.string().min(1).max(200),
});

const registerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(120),
  password: z.string().min(10).max(200),
});

/** GET /api/auth → current session user (null when anonymous). */
export const GET = withRoute(async () => {
  const user = await currentUser();
  const { app } = await getSettings();
  return json({ user, publicSignup: app.publicSignup, appName: app.appName });
});

/** POST /api/auth → login | register | logout */
export const POST = withRoute(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "login");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

  if (action === "logout") {
    await destroySession();
    return json({ ok: true });
  }

  if (action === "login") {
    const parsed = loginSchema.parse(body);
    const email = parsed.email.toLowerCase().trim();
    await assertLoginAllowed(ip, email);
    const user = await findUserByEmail(email);
    const ok = user ? await verifyPassword(user.passwordHash, parsed.password) : false;
    if (!user || !ok || user.disabled) {
      throw new HttpError(401, "ایمیل یا رمز عبور درست نیست.", "INVALID_CREDENTIALS");
    }
    await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") });
    logger.info("user_login", { userId: user.id });
    return json({
      ok: true,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  }

  if (action === "register") {
    const { app } = await getSettings();
    const total = await userCount();
    if (total > 0 && !app.publicSignup)
      throw new HttpError(403, "ثبت‌نام عمومی غیرفعال است.", "SIGNUP_DISABLED");
    const parsed = registerSchema.parse(body);
    const existing = await findUserByEmail(parsed.email);
    if (existing) throw new HttpError(409, "این ایمیل قبلاً ثبت شده است.", "EMAIL_TAKEN");
    const hash = await hashPassword(parsed.password);
    const inserted = await db
      .insert(users)
      .values({
        name: parsed.name,
        email: parsed.email.toLowerCase(),
        passwordHash: hash,
        role: total === 0 ? "ADMIN" : "USER",
      })
      .returning({ id: users.id, name: users.name, email: users.email, role: users.role });
    await createSession(inserted[0].id, { ip, userAgent: req.headers.get("user-agent") });
    logger.info("user_registered", { role: inserted[0].role });
    return json({ ok: true, user: inserted[0] });
  }

  throw new HttpError(400, "عملیات ناشناخته.", "UNKNOWN_ACTION");
});

/** DELETE /api/auth → sign out */
export const DELETE = withRoute(async () => {
  await destroySession();
  return json({ ok: true });
});

/** POST /api/auth with {action:'create-user'} — admin only. */
export const PUT = withRoute(async (req: NextRequest) => {
  await requireAdmin();
  const parsed = registerSchema.parse((await req.json()) ?? {});
  const existing = await findUserByEmail(parsed.email);
  if (existing) throw new HttpError(409, "این ایمیل قبلاً ثبت شده است.", "EMAIL_TAKEN");
  const hash = await hashPassword(parsed.password);
  const inserted = await db
    .insert(users)
    .values({
      name: parsed.name,
      email: parsed.email.toLowerCase(),
      passwordHash: hash,
      role: "USER",
    })
    .returning({ id: users.id, name: users.name, email: users.email, role: users.role });
  logger.info("user_created_by_admin", { userId: inserted[0].id });
  return json({ ok: true, user: inserted[0] });
});
