import { and, eq, gt } from "drizzle-orm";
import { hash, verify } from "@node-rs/argon2";
import { cookies } from "next/headers";
import { db, pool } from "@/db";
import { sessions, users, type User } from "@/db/schema";
import { randomToken, sha256 } from "@/lib/crypto";
import { rateLimit } from "@/lib/ratelimit";
import { getSettings } from "@/lib/settings";
import { HttpError } from "@/lib/http";

export const SESSION_COOKIE = "da_session";
const SESSION_TTL_DAYS = 14;

export const ARGON_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  type: 2 /* argon2id */,
};

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON_OPTIONS);
}

export async function verifyPassword(
  stored: string,
  password: string,
): Promise<boolean> {
  try {
    return await verify(stored, password, ARGON_OPTIONS);
  } catch {
    return false;
  }
}

export async function userCount(): Promise<number> {
  const res = await pool.query<{ count: string }>("select count(*)::text as count from users");
  return Number(res.rows[0]?.count ?? 0);
}

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<void> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  }
  jar.delete(SESSION_COOKIE);
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "USER";
  disabled: boolean;
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const tokenHash = sha256(token);
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      disabled: users.disabled,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row || row.disabled) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role as "ADMIN" | "USER",
    disabled: row.disabled,
  };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new HttpError(401, "برای ادامه باید وارد شوید.", "UNAUTHENTICATED");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN")
    throw new HttpError(403, "شما دسترسی لازم را ندارید.", "FORBIDDEN");
  return user;
}

export async function requireOwnerOrAdmin(
  ownerUserId: string | null,
): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role === "ADMIN") return user;
  if (!ownerUserId || ownerUserId !== user.id)
    throw new HttpError(403, "شما دسترسی لازم را ندارید.", "FORBIDDEN");
  return user;
}

/** Login brute-force protection, keyed per IP and per account. */
export async function assertLoginAllowed(ip: string, email: string): Promise<void> {
  const { app } = await getSettings();
  const limit = app.loginRateLimit || 8;
  const byIp = rateLimit(`login:ip:${ip}`, limit, 10 * 60 * 1000);
  const byEmail = rateLimit(`login:email:${email.toLowerCase()}`, limit, 10 * 60 * 1000);
  if (!byIp.ok || !byEmail.ok) {
    const wait = Math.max(byIp.retryAfterSeconds, byEmail.retryAfterSeconds);
    throw new HttpError(
      429,
      `تعداد تلاش‌های ورود زیاد است؛ لطفاً ${wait} ثانیه دیگر دوباره تلاش کنید.`,
      "RATE_LIMITED",
    );
  }
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, email.toLowerCase().trim()))
    .limit(1);
  return rows[0] ?? null;
}
