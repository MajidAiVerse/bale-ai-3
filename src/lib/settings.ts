import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  appSettings,
  aiProviderSettings,
  baleSettings,
  setupState,
} from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { publishSettingsInvalidation, SETTINGS_CHANNEL, getRedis } from "@/lib/redis";

export interface AppSettings {
  appName: string;
  brandMark: string;
  welcomeText: string;
  accentColor: string;
  theme: "light" | "dark";
  publicSignup: boolean;
  loginRateLimit: number;
  chatRateLimit: number;
  contextMessages: number;
  debugLogContent: boolean;
}

export interface AiSettings {
  configured: boolean;
  displayName: string;
  baseUrl: string | null;
  apiKey: string | null;
  apiKeyMasked: string | null;
  model: string | null;
  systemPrompt: string | null;
  temperature: number;
  maxTokens: number;
  requestTimeout: number;
  maxContextMessages: number;
}

export interface BaleSettings {
  configured: boolean;
  token: string | null;
  botName: string | null;
  botUsername: string | null;
  mode: "webhook" | "polling";
  webhookUrl: string | null;
  webhookRegisteredAt: Date | null;
  lastGetMeAt: Date | null;
  sendRatePerSecond: number;
  sendBurst: number;
  maxSendAttempts: number;
}

export interface SetupStatus {
  status: "PENDING" | "READY" | "DEGRADED";
  webhookSecretHash: string | null;
  readyAt: Date | null;
}

export interface SettingsBundle {
  app: AppSettings;
  ai: AiSettings;
  bale: BaleSettings;
  setup: SetupStatus;
}

let cache: { value: SettingsBundle; at: number } | null = null;
const TTL_MS = 5000;
let subscriber: ReturnType<typeof getRedis> = null;
let subscribed = false;

async function ensureRows(): Promise<void> {
  await db.insert(appSettings).values({ id: 1 }).onConflictDoNothing();
  await db.insert(aiProviderSettings).values({ id: 1 }).onConflictDoNothing();
  await db.insert(baleSettings).values({ id: 1 }).onConflictDoNothing();
  await db.insert(setupState).values({ id: 1 }).onConflictDoNothing();
}

async function load(): Promise<SettingsBundle> {
  await ensureRows();
  const [app] = await db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1);
  const [ai] = await db.select().from(aiProviderSettings).where(eq(aiProviderSettings.id, 1)).limit(1);
  const [bale] = await db.select().from(baleSettings).where(eq(baleSettings.id, 1)).limit(1);
  const [setup] = await db.select().from(setupState).where(eq(setupState.id, 1)).limit(1);

  const token = decryptSecret(bale?.botTokenEnc);
  const apiKey = decryptSecret(ai?.apiKeyEnc);

  return {
    app: {
      appName: app?.appName ?? "دستیار من",
      brandMark: app?.brandMark ?? "د",
      welcomeText: app?.welcomeText ?? "",
      accentColor: app?.accentColor ?? "#0E7C7B",
      theme: (app?.theme as "light" | "dark") ?? "light",
      publicSignup: app?.publicSignup ?? false,
      loginRateLimit: app?.loginRateLimit ?? 8,
      chatRateLimit: app?.chatRateLimit ?? 20,
      contextMessages: app?.contextMessages ?? 12,
      debugLogContent: app?.debugLogContent ?? false,
    },
    ai: {
      configured: Boolean(ai?.baseUrl && apiKey && ai?.model),
      displayName: ai?.displayName ?? "سازگار با OpenAI",
      baseUrl: ai?.baseUrl ?? null,
      apiKey,
      apiKeyMasked: ai?.apiKeyMasked ?? null,
      model: ai?.model ?? null,
      systemPrompt: ai?.systemPrompt ?? null,
      temperature: ai?.temperature ?? 0.7,
      maxTokens: ai?.maxTokens ?? 1024,
      requestTimeout: ai?.requestTimeout ?? 45000,
      maxContextMessages: ai?.maxContextMessages ?? 12,
    },
    bale: {
      configured: Boolean(token),
      token,
      botName: bale?.botName ?? null,
      botUsername: bale?.botUsername ?? null,
      mode: (bale?.mode as "webhook" | "polling") ?? "webhook",
      webhookUrl: bale?.webhookUrl ?? null,
      webhookRegisteredAt: bale?.webhookRegisteredAt ?? null,
      lastGetMeAt: bale?.lastGetMeAt ?? null,
      sendRatePerSecond: bale?.sendRatePerSecond ?? 2,
      sendBurst: bale?.sendBurst ?? 5,
      maxSendAttempts: bale?.maxSendAttempts ?? 5,
    },
    setup: {
      status: (setup?.status as SetupStatus["status"]) ?? "PENDING",
      webhookSecretHash: setup?.webhookSecretHash ?? null,
      readyAt: setup?.readyAt ?? null,
    },
  };
}

function ensureSubscriber(): void {
  if (subscribed) return;
  const redis = getRedis();
  if (!redis) return;
  subscribed = true;
  subscriber = redis.duplicate();
  subscriber.on("error", () => undefined);
  subscriber.subscribe(SETTINGS_CHANNEL).catch(() => undefined);
  subscriber.on("message", (_channel: string, _payload: string) => {
    cache = null;
    logger.debug("settings_cache_invalidated_via_redis");
  });
}

export async function getSettings(fresh = false): Promise<SettingsBundle> {
  ensureSubscriber();
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const value = await load();
  cache = { value, at: Date.now() };
  return value;
}

export function invalidateSettings(): void {
  cache = null;
  void publishSettingsInvalidation();
}

/** Called by the worker after a local write so both processes converge quickly. */
export function primeSettings(value: SettingsBundle): void {
  cache = { value, at: Date.now() };
}

export async function saveAppSettings(
  patch: Partial<AppSettings>,
): Promise<AppSettings> {
  await ensureRows();
  const [row] = await db
    .update(appSettings)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(appSettings.id, 1))
    .returning();
  invalidateSettings();
  void row;
  return (await getSettings()).app;
}

export async function updateAiSettingsRaw(
  patch: Partial<typeof aiProviderSettings.$inferInsert>,
): Promise<void> {
  await ensureRows();
  await db
    .update(aiProviderSettings)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(aiProviderSettings.id, 1));
  invalidateSettings();
}

export async function updateBaleSettingsRaw(
  patch: Partial<typeof baleSettings.$inferInsert>,
): Promise<void> {
  await ensureRows();
  await db
    .update(baleSettings)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(baleSettings.id, 1));
  invalidateSettings();
}

export async function setSetupStatus(
  status: SetupStatus["status"],
  extra: Partial<{ webhookSecretHash: string | null; readyAt: Date | null }> = {},
): Promise<void> {
  await ensureRows();
  await db
    .update(setupState)
    .set({ status, ...extra, updatedAt: new Date() })
    .where(eq(setupState.id, 1));
  invalidateSettings();
}

export async function countRows(): Promise<{ users: number }> {
  const res = await pool.query<{ count: string }>("select count(*)::text as count from users");
  return { users: Number(res.rows[0]?.count ?? 0) };
}
