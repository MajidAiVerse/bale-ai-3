import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Authenticated encryption for every secret that touches the database.
 * The key is read exclusively from the APP_ENCRYPTION_KEY environment variable.
 */
const ALGO = "aes-256-gcm";

function key(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error("APP_ENCRYPTION_KEY is not configured");
  }
  const buf = Buffer.from(raw.trim(), "base64");
  if (buf.length !== 32) {
    // Accept a hex or passphrase style value by deriving a 32 byte key.
    return createHash("sha256").update(raw.trim()).digest();
  }
  return buf;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptSecret(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    const raw = Buffer.from(payload, "base64");
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = createDecipheriv(ALGO, key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Never returns more than a few characters of the original secret. */
export function maskSecret(value: string | null | undefined): string {
  if (!value) return "";
  const v = value.trim();
  if (v.length <= 8) return "••••••••";
  return `${v.slice(0, 4)}${"•".repeat(Math.min(12, v.length - 8))}${v.slice(-4)}`;
}

/** Opaque display mask used when only the encrypted form is stored. */
export function maskedFromStored(): string {
  return "••••••••••••";
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** 256-bit unpredictable webhook path secret. */
export function generateWebhookSecret(): string {
  return randomBytes(32).toString("hex");
}

/** Used to give operators a clear Persian message instead of a stack trace. */
export function encryptionKeyConfigured(): boolean {
  const raw = process.env.APP_ENCRYPTION_KEY;
  return Boolean(raw && raw.trim().length > 0);
}

export const NO_ENCRYPTION_KEY_MESSAGE =
  "کلید رمزنگاری (APP_ENCRYPTION_KEY) پیکربندی نشده است؛ بدون آن ذخیرهٔ Secret ممکن نیست. اسکریپت scripts/bootstrap.sh را اجرا کنید.";

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
