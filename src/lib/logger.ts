type Level = "debug" | "info" | "warn" | "error";

const SECRET_KEY_RE =
  /(token|password|passwd|secret|api[-_]?key|authorization|bot_token|apikey)/i;

/**
 * Structured JSON logging with request/correlation ids.
 * Message content and any secret-looking field is dropped by default;
 * full message bodies are only emitted when DEBUG_LOG_CONTENT=true outside production.
 */
function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY_RE.test(k) ? "[redacted]" : sanitize(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export interface LogContext {
  requestId?: string;
  correlationId?: string;
  userId?: string;
  channel?: string;
  [key: string]: unknown;
}

function allowContent(): boolean {
  return process.env.DEBUG_LOG_CONTENT === "true" && process.env.NODE_ENV !== "production";
}

function emit(level: Level, msg: string, ctx: LogContext = {}) {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg,
    ...(sanitize(ctx) as Record<string, unknown>),
  };
  if (!allowContent()) delete payload.content;
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (msg: string, ctx?: LogContext) => {
    if (process.env.LOG_LEVEL === "debug") emit("debug", msg, ctx);
  },
  info: (msg: string, ctx?: LogContext) => emit("info", msg, ctx),
  warn: (msg: string, ctx?: LogContext) => emit("warn", msg, ctx),
  error: (msg: string, ctx?: LogContext) => emit("error", msg, ctx),
};

export function newRequestId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
