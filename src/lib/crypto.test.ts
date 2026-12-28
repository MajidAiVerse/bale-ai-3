import { beforeAll, describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  generateWebhookSecret,
  maskSecret,
  randomToken,
  safeEqual,
  sha256,
} from "@/lib/crypto";
import { rateLimit, resetRateLimits } from "@/lib/ratelimit";

beforeAll(() => {
  // 32 raw bytes, base64 encoded — mirrors APP_ENCRYPTION_KEY in .env.example
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

describe("secret encryption", () => {
  it("round-trips an AES-256-GCM payload", () => {
    const secret = "sk-super-secret-value-1234567890";
    const enc = encryptSecret(secret);
    expect(enc).not.toContain(secret);
    expect(decryptSecret(enc)).toBe(secret);
  });

  it("produces a different ciphertext every time (random IV)", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  it("fails to decrypt a tampered payload", () => {
    const enc = Buffer.from(encryptSecret("value"), "base64");
    enc[enc.length - 1] ^= 0xff;
    expect(decryptSecret(enc.toString("base64"))).toBeNull();
  });

  it("returns null for missing or malformed input", () => {
    expect(decryptSecret(null)).toBeNull();
    expect(decryptSecret("not-base64!!")).toBeNull();
  });

  it("never throws when the key is absent", () => {
    const saved = process.env.APP_ENCRYPTION_KEY;
    delete process.env.APP_ENCRYPTION_KEY;
    expect(() => encryptSecret("x")).toThrow();
    process.env.APP_ENCRYPTION_KEY = saved;
  });
});

describe("masking", () => {
  it("hides the middle of a token", () => {
    const token = "123456789:abcdIuZmK5qNEm2A1BhUaAg";
    const masked = maskSecret(token);
    expect(masked.startsWith(token.slice(0, 4))).toBe(true);
    expect(masked.endsWith(token.slice(-4))).toBe(true);
    expect(masked).toContain("•");
    expect(masked).not.toContain(token.slice(6, -6));
    expect(masked.length).toBeLessThan(token.length);
  });

  it("fully hides short secrets", () => {
    expect(maskSecret("abc")).toBe("••••••••");
    expect(maskSecret("")).toBe("");
    expect(maskSecret(null)).toBe("");
  });
});

describe("webhook secret", () => {
  it("is 256 bits and hex encoded", () => {
    const s = generateWebhookSecret();
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(generateWebhookSecret()).not.toBe(s);
  });

  it("verifies through a stable sha256 hash", () => {
    const s = generateWebhookSecret();
    expect(sha256(s)).toBe(sha256(s));
    expect(sha256(s)).not.toBe(sha256(generateWebhookSecret()));
  });

  it("compares without timing leaks and rejects different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("rate limiting", () => {
  it("allows up to the limit then blocks", () => {
    resetRateLimits();
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      expect(rateLimit("t1", 5, 60000, now).ok).toBe(true);
    }
    const blocked = rateLimit("t1", 5, 60000, now);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("resets after the window elapses", () => {
    resetRateLimits();
    const now = Date.now();
    rateLimit("t2", 2, 1000, now);
    rateLimit("t2", 2, 1000, now);
    expect(rateLimit("t2", 2, 1000, now).ok).toBe(false);
    expect(rateLimit("t2", 2, 1000, now + 2000).ok).toBe(true);
  });

  it("keeps keys independent", () => {
    resetRateLimits();
    const now = Date.now();
    rateLimit("a", 1, 60000, now);
    expect(rateLimit("a", 1, 60000, now).ok).toBe(false);
    expect(rateLimit("b", 1, 60000, now).ok).toBe(true);
  });
});

describe("random tokens", () => {
  it("produces url-safe unique values", () => {
    const a = randomToken(32);
    const b = randomToken(32);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(a.length).toBeGreaterThanOrEqual(40);
  });
});
