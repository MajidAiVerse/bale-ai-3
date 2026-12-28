import { NextRequest, NextResponse } from "next/server";

/**
 * Security headers.
 *
 * ERR_BLOCKED_BY_RESPONSE on an iframe happens when the framed document's
 * X-Frame-Options or CSP `frame-ancestors` does not list the PARENT origin.
 * In this platform the iframe URL is `https://<id>.arena.site` but the parent
 * page is `https://arena.ai` (and in nested chains huggingface.co /
 * *.static.hf.space also appear in arena.ai's own frame-ancestors policy).
 * All of them must be listed here.
 *
 * Production overrides: set ALLOWED_FRAME_ORIGINS to your own origins; set it
 * to an empty string to restore `frame-ancestors 'none'` + X-Frame-Options DENY.
 */
const DEFAULT_FRAME_ORIGINS = [
  "https://arena.ai",
  "https://*.arena.ai",
  "https://arena.site",
  "https://*.arena.site",
  "https://*.staging.arena.site",
  "https://huggingface.co",
  "https://*.static.hf.space",
].join(",");

function parseList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function allowedFrameOrigins(): string[] {
  const raw = process.env.ALLOWED_FRAME_ORIGINS ?? (process.env.NODE_ENV === "production" ? "" : DEFAULT_FRAME_ORIGINS);
  // "*" means allow any https embedder (explicit opt-in only).
  if (parseList(raw).includes("*")) return ["*"];
  return parseList(raw);
}

export function middleware(req: NextRequest): NextResponse {
  const res = NextResponse.next();
  const isProd = process.env.NODE_ENV === "production";
  const isSecure = req.nextUrl.protocol === "https:";

  const frameOrigins = allowedFrameOrigins();
  const framing = ["'self'", ...frameOrigins].join(" ");

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${framing}`,
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    ...(isSecure ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  res.headers.set("x-content-type-options", "nosniff");
  res.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  res.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.headers.set("content-security-policy", csp);
  res.headers.set("x-request-id", req.headers.get("x-request-id") ?? crypto.randomUUID());

  // Required when the embedding page sets COEP: require-corp.
  res.headers.set("cross-origin-resource-policy", frameOrigins.length ? "cross-origin" : "same-origin");

  if (frameOrigins.length === 0) {
    // No allowlist → hard deny. XFO covers legacy agents, COOP protects the opener.
    res.headers.set("x-frame-options", "DENY");
    res.headers.set("cross-origin-opener-policy", "same-origin");
  }
  // With an allowlist we deliberately send NO x-frame-options and NO COOP:
  // both would override the CSP allowlist for a cross-origin iframe.

  if (isProd && isSecure) {
    res.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains; preload");
  }
  if (req.nextUrl.pathname.startsWith("/api/")) {
    res.headers.set("cache-control", "no-store");
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|images/|fonts/).*)"],
};
