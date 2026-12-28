import { eq } from "drizzle-orm";
import { db } from "@/db";
import { setupState } from "@/db/schema";
import { decryptSecret, encryptSecret, generateWebhookSecret, sha256 } from "@/lib/crypto";
import { invalidateSettings } from "@/lib/settings";

/**
 * Webhook path secret: 256-bit, unpredictable, stored as a hash for
 * verification and encrypted for re-registration. Never returned to clients.
 */
export async function getWebhookSecret(): Promise<string> {
  const rows = await db
    .select({ enc: setupState.webhookSecretEnc, hash: setupState.webhookSecretHash })
    .from(setupState)
    .where(eq(setupState.id, 1))
    .limit(1);
  const row = rows[0];
  const existing = row ? decryptSecret(row.enc) : null;
  if (existing) return existing;

  const secret = generateWebhookSecret();
  await db
    .update(setupState)
    .set({
      webhookSecretEnc: encryptSecret(secret),
      webhookSecretHash: sha256(secret),
      updatedAt: new Date(),
    })
    .where(eq(setupState.id, 1));
  invalidateSettings();
  return secret;
}

export async function verifyWebhookSecret(candidate: string): Promise<boolean> {
  const rows = await db
    .select({ hash: setupState.webhookSecretHash })
    .from(setupState)
    .where(eq(setupState.id, 1))
    .limit(1);
  const stored = rows[0]?.hash;
  if (!stored) return false;
  return stored === sha256(candidate);
}
