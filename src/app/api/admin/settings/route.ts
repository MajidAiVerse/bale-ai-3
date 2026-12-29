import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { json, withRoute } from "@/lib/http";
import { getSettings, saveAppSettings, updateAiSettingsRaw } from "@/lib/settings";
import {
  encryptSecret,
  maskSecret,
  encryptionKeyConfigured,
  NO_ENCRYPTION_KEY_MESSAGE,
} from "@/lib/crypto";
import { HttpError } from "@/lib/http";
import { orchestrator } from "@/modules/ai/orchestrator";
import { logger } from "@/lib/logger";
import { audit } from "@/modules/audit/log";

export const runtime = "nodejs";

/** GET /api/admin/settings → full (secret-free) configuration view. */
export const GET = withRoute(async () => {
  await requireAdmin();
  const s = await getSettings();
  return json({
    app: s.app,
    ai: {
      displayName: s.ai.displayName,
      baseUrl: s.ai.baseUrl,
      model: s.ai.model,
      apiKeyMasked: s.ai.apiKeyMasked,
      systemPrompt: s.ai.systemPrompt,
      temperature: s.ai.temperature,
      maxTokens: s.ai.maxTokens,
      requestTimeout: s.ai.requestTimeout,
      maxContextMessages: s.ai.maxContextMessages,
      configured: s.ai.configured,
    },
    bale: {
      mode: s.bale.mode,
      sendRatePerSecond: s.bale.sendRatePerSecond,
      maxSendAttempts: s.bale.maxSendAttempts,
      botName: s.bale.botName,
      botUsername: s.bale.botUsername,
      configured: s.bale.configured,
    },
    encryptionKeyConfigured: Boolean(process.env.APP_ENCRYPTION_KEY),
  });
});

const appSchema = z.object({
  appName: z.string().min(1).max(60).optional(),
  brandMark: z.string().min(1).max(3).optional(),
  welcomeText: z.string().max(2000).optional(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  theme: z.enum(["light", "dark"]).optional(),
  publicSignup: z.boolean().optional(),
  loginRateLimit: z.number().int().min(3).max(100).optional(),
  chatRateLimit: z.number().int().min(1).max(500).optional(),
  contextMessages: z.number().int().min(1).max(100).optional(),
  debugLogContent: z.boolean().optional(),
});

const aiSchema = z.object({
  displayName: z.string().max(80).optional(),
  baseUrl: z.string().url().max(400).optional(),
  apiKey: z.string().max(400).optional(),
  model: z.string().min(1).max(120).optional(),
  systemPrompt: z.string().max(8000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(16).max(8192).optional(),
  requestTimeout: z.number().int().min(3000).max(180000).optional(),
  maxContextMessages: z.number().int().min(1).max(100).optional(),
});

const baleSchema = z.object({
  sendRatePerSecond: z.number().min(0.1).max(30).optional(),
  maxSendAttempts: z.number().int().min(1).max(10).optional(),
  mode: z.enum(["webhook", "polling"]).optional(),
});

const bodySchema = z.object({
  app: appSchema.partial().optional(),
  ai: aiSchema.partial().optional(),
  bale: baleSchema.partial().optional(),
});

/** PATCH /api/admin/settings */
export const PATCH = withRoute(async (req: NextRequest) => {
  const admin = await requireAdmin();
  const parsed = bodySchema.parse((await req.json().catch(() => ({}))) ?? {});
  const changed: string[] = [];

  if (parsed.app && Object.keys(parsed.app).length) {
    await saveAppSettings(parsed.app);
    changed.push("app");
  }

  if (parsed.ai && Object.keys(parsed.ai).length) {
    if (parsed.ai.apiKey && parsed.ai.apiKey.length > 0 && !encryptionKeyConfigured())
      throw new HttpError(503, NO_ENCRYPTION_KEY_MESSAGE, "NO_ENCRYPTION_KEY");
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    const { apiKey, ...rest } = parsed.ai;
    Object.assign(patch, rest);
    if (apiKey && apiKey.length > 0) {
      patch.apiKeyEnc = encryptSecret(apiKey);
      patch.apiKeyMasked = maskSecret(apiKey);
    }
    await updateAiSettingsRaw(patch as never);
    orchestrator.invalidate();
    changed.push("ai");
  }

  if (parsed.bale && Object.keys(parsed.bale).length) {
    const { updateBaleSettingsRaw } = await import("@/lib/settings");
    await updateBaleSettingsRaw({ ...parsed.bale, updatedAt: new Date() } as never);
    changed.push("bale");
  }

  await audit({
    actorUserId: admin.id,
    actorEmail: admin.email,
    action: "settings.update",
    targetType: "settings",
    targetId: changed.join(","),
    metadata: { sections: changed },
  });
  logger.info("settings_updated", { actor: admin.id, sections: changed });

  const s = await getSettings();
  return json({
    ok: true,
    app: s.app,
    ai: {
      displayName: s.ai.displayName,
      baseUrl: s.ai.baseUrl,
      model: s.ai.model,
      apiKeyMasked: s.ai.apiKeyMasked,
      systemPrompt: s.ai.systemPrompt,
      temperature: s.ai.temperature,
      maxTokens: s.ai.maxTokens,
      requestTimeout: s.ai.requestTimeout,
      maxContextMessages: s.ai.maxContextMessages,
      configured: s.ai.configured,
    },
    bale: {
      mode: s.bale.mode,
      sendRatePerSecond: s.bale.sendRatePerSecond,
      maxSendAttempts: s.bale.maxSendAttempts,
      configured: s.bale.configured,
    },
  });
});
