import { bridgeConfigured, bridgeHealth } from "@/modules/bale/teammanager-bridge";
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { users, setupState } from "@/db/schema";
import {
  countRows,
  getSettings,
  invalidateSettings,
  setSetupStatus,
  updateAiSettingsRaw,
  updateBaleSettingsRaw,
} from "@/lib/settings";
import { findUserByEmail, hashPassword, requireAdmin, userCount } from "@/lib/auth";
import {
  encryptSecret,
  generateWebhookSecret,
  decryptSecret,
  sha256,
  maskSecret,
  encryptionKeyConfigured,
  NO_ENCRYPTION_KEY_MESSAGE,
} from "@/lib/crypto";
import { json, withRoute, HttpError } from "@/lib/http";
import { redisPing } from "@/lib/redis";
import { BaleClient, describeBaleError } from "@/modules/bale/client";
import { orchestrator, userFacingAiError } from "@/modules/ai/orchestrator";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

function baseUrl(req: NextRequest): string {
  const configured = process.env.APP_BASE_URL;
  if (configured) return configured.replace(/\/$/, "");
  return req.nextUrl.origin;
}

function isHttps(url: string): boolean {
  return url.startsWith("https://");
}

async function workerBeat(): Promise<{ ok: boolean; ageSeconds: number | null; mode: string }> {
  try {
    const res = await pool.query<{ last_beat_at: Date; mode: string }>(
      "select last_beat_at, mode from worker_heartbeats where id = 1",
    );
    const row = res.rows[0];
    if (!row) return { ok: false, ageSeconds: null, mode: "—" };
    const age = Math.round((Date.now() - new Date(row.last_beat_at).getTime()) / 1000);
    return { ok: age <= 45, ageSeconds: age, mode: row.mode };
  } catch {
    return { ok: false, ageSeconds: null, mode: "—" };
  }
}

async function prerequisites(req: NextRequest) {
  let dbOk = false;
  try {
    await pool.query("select 1");
    dbOk = true;
  } catch {
    dbOk = false;
  }
  const redisOk = await redisPing();
  const worker = await workerBeat();
  const url = baseUrl(req);
  const prod = process.env.NODE_ENV === "production";
  return {
    database: { ok: dbOk, label: dbOk ? "PostgreSQL در دسترس است" : "PostgreSQL در دسترس نیست" },
    redis: {
      ok: redisOk,
      configured: Boolean(process.env.REDIS_URL),
      label: redisOk
        ? "Redis در دسترس است"
        : process.env.REDIS_URL
          ? "Redis پاسخ نمی‌دهد"
          : "Redis پیکربندی نشده (اختیاری)",
    },
    worker: { ok: worker.ok, ageSeconds: worker.ageSeconds, mode: worker.mode },
    baseUrl: { value: url, configured: Boolean(process.env.APP_BASE_URL) },
    https: { ok: isHttps(url), value: url, production: prod },
    environment: process.env.NODE_ENV ?? "development",
  };
}

async function fullStatus(req: NextRequest) {
  const settings = await getSettings();
  const pre = await prerequisites(req);
  const { users: userTotal } = await countRows();
  const setup = settings.setup;

  let webhook: { state: string; url: string | null; lastError?: string } = {
    state: "not_applicable",
    url: null,
  };
  if (settings.bale.configured) {
    if (settings.bale.mode === "polling") {
      webhook = { state: "not_applicable", url: null };
    } else if (!settings.bale.webhookUrl) {
      webhook = { state: "failed", url: null, lastError: "وب‌هوک ثبت نشده است." };
    } else {
      webhook = { state: "active", url: maskWebhook(settings.bale.webhookUrl) };
    }
  }

  const bridgeMode=bridgeConfigured();
  const bridgeReady=bridgeMode&&await bridgeHealth();
  const ready =
    setup.status === "READY" &&
    (bridgeMode ? bridgeReady : settings.ai.configured) &&
    settings.bale.configured &&
    pre.database.ok &&
    pre.worker.ok;

  return {
    status: ready ? "READY" : setup.status === "READY" ? "DEGRADED" : setup.status,
    setupCompleted: setup.status === "READY",
    adminExists: userTotal > 0,
    counts: { users: userTotal },
    prerequisites: pre,
    ai: {
      configured: settings.ai.configured,
      displayName: settings.ai.displayName,
      model: settings.ai.model,
      baseUrl: settings.ai.baseUrl,
      apiKeyMasked: settings.ai.apiKeyMasked,
      temperature: settings.ai.temperature,
      maxTokens: settings.ai.maxTokens,
      requestTimeout: settings.ai.requestTimeout,
      maxContextMessages: settings.ai.maxContextMessages,
      systemPrompt: settings.ai.systemPrompt,
    },
    bale: {
      configured: settings.bale.configured,
      bridgeMode, bridgeReady,
      botName: settings.bale.botName,
      botUsername: settings.bale.botUsername,
      mode: settings.bale.mode,
      tokenMasked: settings.bale.token ? maskSecret(settings.bale.token) : null,
      webhookRegisteredAt: settings.bale.webhookRegisteredAt,
      lastGetMeAt: settings.bale.lastGetMeAt,
      sendRatePerSecond: settings.bale.sendRatePerSecond,
      maxSendAttempts: settings.bale.maxSendAttempts,
    },
    app: settings.app,
    webhook,
  };
}

function maskWebhook(url: string): string {
  return url.replace(/\/([0-9a-f]{16})[0-9a-f]+/i, "/$1••••••••");
}

const adminSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(120),
  password: z.string().min(10).max(200),
});

const aiSchema = z.object({
  baseUrl: z.string().url().max(400),
  apiKey: z.string().max(400).optional().or(z.literal("")),
  model: z.string().min(1).max(120),
  displayName: z.string().max(80).optional(),
  systemPrompt: z.string().max(8000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(16).max(8192).optional(),
  requestTimeout: z.number().int().min(3000).max(180000).optional(),
  maxContextMessages: z.number().int().min(1).max(100).optional(),
});

const baleSchema = z.object({
  token: z.string().max(200).optional().or(z.literal("")),
  mode: z.enum(["webhook", "polling"]).optional(),
  sendRatePerSecond: z.number().min(0.1).max(30).optional(),
  maxSendAttempts: z.number().int().min(1).max(10).optional(),
});

type StepResult = Record<string, unknown>;

async function webhookUrlFor(req: NextRequest, secret: string): Promise<string> {
  return `${baseUrl(req)}/api/bale/webhook/${secret}`;
}

async function createWebhookSecret(): Promise<string> {
  const secret = generateWebhookSecret();
  await db
    .update(setupState)
    .set({ webhookSecretHash: sha256(secret), webhookSecretEnc: encryptSecret(secret), updatedAt: new Date() })
    .where(eq(setupState.id, 1));
  invalidateSettings();
  return secret;
}

async function existingWebhookSecret(): Promise<string | null> {
  const rows = await db
    .select({ enc: setupState.webhookSecretEnc })
    .from(setupState)
    .where(eq(setupState.id, 1))
    .limit(1);
  return decryptSecret(rows[0]?.enc ?? null);
}

async function activate(req: NextRequest): Promise<StepResult> {
  const settings = await getSettings();
  const steps: Array<{ key: string; label: string; ok: boolean; detail: string }> = [];

  const pre = await prerequisites(req);
  steps.push({
    key: "database",
    label: "پایگاه داده",
    ok: pre.database.ok,
    detail: pre.database.label,
  });
  steps.push({ key: "worker", label: "Worker", ok: pre.worker.ok, detail: pre.worker.ok ? "فعال است" : "در حال اجرا نیست" });
  const bridgeMode=bridgeConfigured();
  const bridgeReady=bridgeMode&&await bridgeHealth(true);
  const engineReady=bridgeMode?bridgeReady:settings.ai.configured;
  steps.push({
    key: "ai",
    label: bridgeMode?"اتصال تیم‌منیجر":"موتور هوش مصنوعی",
    ok: engineReady,
    detail: bridgeMode?(bridgeReady?"اتصال داخلی تأیید شد":"اتصال داخلی تیم‌منیجر برقرار نیست"):(settings.ai.configured ? `متصل به ${settings.ai.model}` : "هوش مصنوعی هنوز تنظیم نشده است"),
  });

  if (!engineReady || !settings.bale.configured) {
    await setSetupStatus("PENDING");
    return {
      ok: false,
      steps,
      error: !engineReady
        ? (bridgeMode?"اتصال داخلی تیم‌منیجر برقرار نیست.":"هوش مصنوعی هنوز تنظیم نشده است؛ بخش «موتور پاسخ‌گویی» را کامل کنید.")
        : "اتصال به بله برقرار نشده است؛ توکن بازو را وارد و آزمایش کنید.",
    };
  }

  const url = baseUrl(req);
  const prod = process.env.NODE_ENV === "production";
  if (prod && settings.bale.mode === "webhook" && !isHttps(url)) {
    return { ok: false, steps, error: "در محیط Production فقط دامنهٔ HTTPS پذیرفته می‌شود." };
  }

  if (!pre.database.ok || !pre.worker.ok) {
    await setSetupStatus("DEGRADED");
    return { ok: false, steps, error: "پایگاه داده یا Worker آماده نیست." };
  }
  if(!bridgeMode){
  const aiTest = await orchestrator.testConnection();
  if (!aiTest.ok) {
    await setSetupStatus("DEGRADED");
    return { ok: false, steps, error: aiTest.error || "ارتباط با هوش مصنوعی برقرار نشد." };
  }
  }

  // 1) getMe
  const client = new BaleClient({ token: settings.bale.token! });
  try {
    const me = await client.getMe();
    await updateBaleSettingsRaw({
      botName: me.first_name ?? null,
      botUsername: me.username ?? null,
      lastGetMeAt: new Date(),
    });
    steps.push({ key: "getMe", label: "اعتبارسنجی توکن بازو", ok: true, detail: `@${me.username ?? "—"}` });
  } catch (err) {
    steps.push({ key: "getMe", label: "اعتبارسنجی توکن بازو", ok: false, detail: describeBaleError(err) });
    await setSetupStatus("DEGRADED");
    return { ok: false, steps, error: describeBaleError(err) };
  }

  if (settings.bale.mode === "webhook") {
    if (!isHttps(url)) {
      steps.push({
        key: "webhook",
        label: "ثبت وب‌هوک",
        ok: false,
        detail: "آدرس APP_BASE_URL باید HTTPS باشد.",
      });
      await setSetupStatus("DEGRADED");
      return { ok: false, steps, error: "برای فعال‌سازی وب‌هوک، دامنهٔ HTTPS لازم است." };
    }
    let secret = await existingWebhookSecret();
    if (!secret) secret = await createWebhookSecret();
    const hookUrl = await webhookUrlFor(req, secret);
    try {
      await client.setWebhook(hookUrl);
      await updateBaleSettingsRaw({ webhookUrl: hookUrl, webhookRegisteredAt: new Date() });
      const info = await client.getWebhookInfo();
      steps.push({
        key: "webhook",
        label: "ثبت وب‌هوک",
        ok: info.url === hookUrl,
        detail: info.url === hookUrl ? "وب‌هوک فعال شد" : "سرور بله URL را ثبت نکرد",
      });
      if (info.url !== hookUrl) {
        await setSetupStatus("DEGRADED");
        return { ok: false, steps, error: "وب‌هوک ثبت نشد." };
      }
    } catch (err) {
      steps.push({ key: "webhook", label: "ثبت وب‌هوک", ok: false, detail: describeBaleError(err) });
      await setSetupStatus("DEGRADED");
      return { ok: false, steps, error: describeBaleError(err) };
    }
  } else {
    // polling mode: webhook must be removed first
    try {
      await client.deleteWebhook();
      await updateBaleSettingsRaw({ webhookUrl: null, webhookRegisteredAt: null });
      steps.push({ key: "webhook", label: "وب‌هوک", ok: true, detail: "حذف شد؛ حالت Long Polling فعال است" });
    } catch (err) {
      steps.push({ key: "webhook", label: "وب‌هوک", ok: false, detail: describeBaleError(err) });
      await setSetupStatus("DEGRADED");
      return { ok: false, steps, error: describeBaleError(err) };
    }
  }

  await setSetupStatus("READY", { readyAt: new Date() });
  invalidateSettings();
  orchestrator.invalidate();
  logger.info("setup_activated", { mode: settings.bale.mode });

  return {
    ok: true,
    steps,
    status: "READY",
    webhookUrl: settings.bale.mode === "webhook" ? maskWebhook((await getSettings()).bale.webhookUrl ?? "") : null,
  };
}

export const GET = withRoute(async (req: NextRequest) => {
  return json(await fullStatus(req));
});

export const POST = withRoute(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");

  // The very first admin bootstraps the system and needs no session yet;
  // until that account exists only "create-admin" is reachable.
  const total = await userCount();
  if (total === 0 && action !== "create-admin") {
    throw new HttpError(401, "ابتدا حساب مدیر بسازید.", "UNAUTHENTICATED");
  }
  const admin = total === 0 ? null : await requireAdmin();

  switch (action) {
    case "create-admin": {
      if (total > 0) {
        if (!admin) throw new HttpError(403, "دسترسی لازم نیست.", "FORBIDDEN");
        const { publicSignup } = (await getSettings()).app;
        if (!publicSignup) throw new HttpError(403, "ثبت‌نام عمومی غیرفعال است.", "FORBIDDEN");
      }
      const parsed = adminSchema.parse(body.data ?? {});
      const exists = await findUserByEmail(parsed.email);
      if (exists) throw new HttpError(409, "این ایمیل قبلاً ثبت شده است.", "EMAIL_TAKEN");
      const hash = await hashPassword(parsed.password);
      const inserted = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(362941731)`);
        const count = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
        if (total === 0 && count[0].count !== 0)
          throw new HttpError(409, "حساب مدیر قبلاً ایجاد شده است.", "ADMIN_EXISTS");
        return tx.insert(users).values({
          name: parsed.name,
          email: parsed.email.toLowerCase(),
          passwordHash: hash,
          role: total === 0 ? "ADMIN" : "USER",
        }).returning({ id: users.id, email: users.email });
      });
      if (total === 0) {
        // Sign the founder in so the rest of the wizard can run immediately.
        const { createSession } = await import("@/lib/auth");
        await createSession(inserted[0].id, {
          ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
          userAgent: req.headers.get("user-agent"),
        });
      }
      logger.info("admin_created", { email: parsed.email });
      return json({ ok: true });
    }

    case "save-ai": {
      if (!encryptionKeyConfigured())
        throw new HttpError(503, NO_ENCRYPTION_KEY_MESSAGE, "NO_ENCRYPTION_KEY");
      const parsed = aiSchema.parse(body.data ?? {});
      const patch: Record<string, unknown> = {
        baseUrl: parsed.baseUrl.replace(/\/$/, ""),
        model: parsed.model,
        displayName: parsed.displayName || "سازگار با OpenAI",
        systemPrompt: parsed.systemPrompt ?? "",
        updatedAt: new Date(),
      };
      if (parsed.temperature !== undefined) patch.temperature = parsed.temperature;
      if (parsed.maxTokens !== undefined) patch.maxTokens = parsed.maxTokens;
      if (parsed.requestTimeout !== undefined) patch.requestTimeout = parsed.requestTimeout;
      if (parsed.maxContextMessages !== undefined)
        patch.maxContextMessages = parsed.maxContextMessages;
      if (parsed.apiKey && parsed.apiKey.length > 0) {
        patch.apiKeyEnc = encryptSecret(parsed.apiKey);
        patch.apiKeyMasked = maskSecret(parsed.apiKey);
      }
      await updateAiSettingsRaw(patch as never);
      orchestrator.invalidate();
      logger.info("ai_settings_saved", { model: parsed.model, baseUrl: parsed.baseUrl });
      return json({ ok: true, status: await fullStatus(req) });
    }

    case "test-teammanager-bridge": {
      const ok=bridgeConfigured()&&await bridgeHealth(true);
      return json({ok,error:ok?undefined:"اتصال داخلی تیم‌منیجر برقرار نیست."});
    }
    case "test-ai": {
      const result = await orchestrator.testConnection();
      return json(result);
    }

    case "save-bale": {
      if (!encryptionKeyConfigured())
        throw new HttpError(503, NO_ENCRYPTION_KEY_MESSAGE, "NO_ENCRYPTION_KEY");
      const parsed = baleSchema.parse(body.data ?? {});
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.token && parsed.token.length > 0) {
        patch.botTokenEnc = encryptSecret(parsed.token);
      }
      if (parsed.mode) patch.mode = parsed.mode;
      if (parsed.sendRatePerSecond !== undefined) patch.sendRatePerSecond = parsed.sendRatePerSecond;
      if (parsed.maxSendAttempts !== undefined) patch.maxSendAttempts = parsed.maxSendAttempts;
      await updateBaleSettingsRaw(patch as never);
      logger.info("bale_settings_saved", { mode: parsed.mode ?? "unchanged" });
      return json({ ok: true, status: await fullStatus(req) });
    }

    case "test-bale": {
      const settings = await getSettings();
      if (!settings.bale.token)
        return json({ ok: false, error: "هنوز توکن بازویی ذخیره نشده است." }, { status: 400 });
      try {
        const client = new BaleClient({ token: settings.bale.token });
        const started = Date.now();
        const me = await client.getMe();
        await updateBaleSettingsRaw({
          botName: me.first_name ?? null,
          botUsername: me.username ?? null,
          lastGetMeAt: new Date(),
        });
        return json({
          ok: true,
          latencyMs: Date.now() - started,
          bot: { name: me.first_name, username: me.username, id: me.id },
        });
      } catch (err) {
        return json({ ok: false, error: describeBaleError(err) }, { status: 502 });
      }
    }

    case "activate": {
      const result = await activate(req);
      if (result.ok) {
        await db
          .update(setupState)
          .set({ status: "READY", readyAt: new Date(), updatedAt: new Date() })
          .where(eq(setupState.id, 1));
      }
      return json({ ...result, status: await fullStatus(req) });
    }

    case "status":
      return json(await fullStatus(req));

    default:
      throw new HttpError(400, "عملیات ناشناخته.", "UNKNOWN_ACTION");
  }
});


