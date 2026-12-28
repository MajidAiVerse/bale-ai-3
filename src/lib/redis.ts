import Redis from "ioredis";

/**
 * Optional Redis connection. Everything degrades gracefully when REDIS_URL is
 * not configured: settings invalidation falls back to a short TTL cache and
 * the poller lock falls back to a no-op (single instance only).
 */
let client: Redis | null | undefined;

export function getRedis(): Redis | null {
  if (client !== undefined) return client;
  const url = process.env.REDIS_URL;
  if (!url) {
    client = null;
    return null;
  }
  try {
    const redis = new Redis(url, {
      connectTimeout: 2500,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 300, 5000),
    });
    redis.on("error", () => {
      /* connection problems are surfaced through /api/health, not thrown here */
    });
    client = redis;
  } catch {
    client = null;
  }
  return client;
}

export async function redisPing(): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  try {
    const res = await redis.ping();
    return res === "PONG";
  } catch {
    return false;
  }
}

export const SETTINGS_CHANNEL = "settings:invalidate";

export async function publishSettingsInvalidation(): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.publish(SETTINGS_CHANNEL, String(Date.now()));
  } catch {
    /* ignore — TTL cache still picks the change up */
  }
}

export async function withRedisLock<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
  fallback: () => Promise<T>,
): Promise<T> {
  const redis = getRedis();
  if (!redis) return fallback();
  try {
    const ok = await redis.set(key, "1", "PX", ttlMs, "NX");
    if (ok !== "OK") return fallback();
  } catch {
    return fallback();
  }
  try {
    return await fn();
  } finally {
    try {
      await redis.del(key);
    } catch {
      /* ignore */
    }
  }
}
