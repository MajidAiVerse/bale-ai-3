import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { json, withRoute, HttpError } from "@/lib/http";
import { getSettings, updateBaleSettingsRaw } from "@/lib/settings";
import { BaleClient, describeBaleError } from "@/modules/bale/client";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

function baseUrl(req: NextRequest): string {
  return (process.env.APP_BASE_URL || req.nextUrl.origin).replace(/\/$/, "");
}

const schema = z.object({ action: z.string().min(1).max(40) });

async function clientFromSettings(): Promise<BaleClient> {
  const { bale } = await getSettings();
  if (!bale.token) throw new HttpError(400, "هنوز توکن بازویی ذخیره نشده است.", "NO_TOKEN");
  return new BaleClient({ token: bale.token });
}

/** GET /api/admin/bale → live webhook info + bot identity. */
export const GET = withRoute(async () => {
  await requireAdmin();
  const { bale } = await getSettings();
  if (!bale.configured) return json({ configured: false });
  const client = await clientFromSettings();
  try {
    const info = await client.getWebhookInfo();
    return json({
      configured: true,
      bot: { name: bale.botName, username: bale.botUsername },
      mode: bale.mode,
      webhook: {
        url: bale.webhookUrl ? mask(bale.webhookUrl) : null,
        registeredAt: bale.webhookRegisteredAt,
        live: info.url ? mask(info.url) : null,
        active: Boolean(info.url),
      },
      lastGetMeAt: bale.lastGetMeAt,
    });
  } catch (err) {
    return json({
      configured: true,
      bot: { name: bale.botName, username: bale.botUsername },
      mode: bale.mode,
      webhook: { url: bale.webhookUrl ? mask(bale.webhookUrl) : null, active: false },
      error: describeBaleError(err),
    });
  }
});

function mask(url: string): string {
  return url.replace(/\/([0-9a-f]{16})[0-9a-f]+/i, "/$1••••••••");
}

export const POST = withRoute(async (req: NextRequest) => {
  await requireAdmin();
  const body = schema.parse((await req.json().catch(() => ({}))) ?? {});
  const { bale } = await getSettings();
  if (!bale.token) throw new HttpError(400, "هنوز توکن بازویی ذخیره نشده است.", "NO_TOKEN");
  const client = await clientFromSettings();

  switch (body.action) {
    case "register-webhook": {
      const url = baseUrl(req);
      if (!url.startsWith("https://"))
        throw new HttpError(400, "برای ثبت وب‌هوک، APP_BASE_URL باید HTTPS باشد.", "HTTPS_REQUIRED");
      const { getWebhookSecret } = await import("@/modules/bale/secret");
      const secret = await getWebhookSecret();
      const hook = `${url}/api/bale/webhook/${secret}`;
      try {
        await client.setWebhook(hook);
        await updateBaleSettingsRaw({ webhookUrl: hook, webhookRegisteredAt: new Date() });
        const info = await client.getWebhookInfo();
        logger.info("webhook_registered", { active: Boolean(info.url) });
        return json({ ok: true, url: mask(hook), active: Boolean(info.url) });
      } catch (err) {
        return json({ ok: false, error: describeBaleError(err) }, { status: 502 });
      }
    }
    case "delete-webhook": {
      try {
        await client.deleteWebhook();
        await updateBaleSettingsRaw({ webhookUrl: null, webhookRegisteredAt: null });
        logger.info("webhook_deleted", {});
        return json({ ok: true });
      } catch (err) {
        return json({ ok: false, error: describeBaleError(err) }, { status: 502 });
      }
    }
    case "webhook-info": {
      try {
        const info = await client.getWebhookInfo();
        return json({ ok: true, active: Boolean(info.url), url: info.url ? mask(info.url) : null });
      } catch (err) {
        return json({ ok: false, error: describeBaleError(err) }, { status: 502 });
      }
    }
    case "test-token": {
      try {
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
    default:
      throw new HttpError(400, "عملیات ناشناخته.", "UNKNOWN_ACTION");
  }
});
