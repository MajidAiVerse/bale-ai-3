import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { pool } from "@/db";
import { logger } from "@/lib/logger";

export interface AuditInput {
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
}

const FORBIDDEN_KEYS = /(secret|token|password|api[-_]?key|authorization)/i;

/** Recursively strips anything that could hold a secret before persisting. */
function scrub(value: unknown, depth = 0): unknown {
  if (depth > 5) return null;
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 30).map((v) => scrub(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = FORBIDDEN_KEYS.test(k) ? "[redacted]" : scrub(v, depth + 1);
    }
    return out;
  }
  return null;
}

/** Writes an audit entry. Never records previous/new secret values. */
export async function audit(input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorUserId: input.actorUserId ?? null,
      actorEmail: input.actorEmail ?? null,
      action: input.action.slice(0, 64),
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      requestId: input.requestId ?? null,
      metadata: (scrub(input.metadata ?? {}) ?? {}) as Record<string, unknown>,
    });
  } catch (err) {
    logger.warn("audit_write_failed", { error: err });
  }
}

export async function listAudit(limit = 100) {
  const rows = await db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(limit, 300));
  return rows;
}

export { eq, pool };
