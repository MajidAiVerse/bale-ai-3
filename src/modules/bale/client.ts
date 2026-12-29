/**
 * Bale Client — a small, fully typed HTTP client for the official Bot API.
 *
 * Reference: https://docs.bale.ai/  (fetched and verified for this build)
 *   • Base URL            : https://tapi.bale.ai/bot<TOKEN>/METHOD_NAME
 *   • Transport           : HTTPS + JSON (GET/POST), response always has `ok`
 *   • Errors              : `error_code` + optional `parameters.retry_after`
 *   • setWebhook accepts  : `url` only — no `secret_token` is documented
 *   • Webhook ports       : 443 and 88
 *   • chat/user ids       : up to 52 significant bits → 64-bit signed integers
 *   • updates are kept    : last 2000 for 24h (not a durable queue)
 *
 * No third-party Bale/Telegram library is used, and no undocumented endpoint
 * (web.bale.ai, @ai_bot, "Bale AI" inference, …) is ever contacted.
 */

export type BaleMethod =
  | "getMe"
  | "getUpdates"
  | "setWebhook"
  | "deleteWebhook"
  | "getWebhookInfo"
  | "sendMessage"
  | "sendChatAction";

export interface BaleUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  can_join_groups?: boolean;
}

export interface BaleChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface BaleMessage {
  message_id: number;
  from?: BaleUser;
  chat: BaleChat;
  date: number;
  text?: string;
}

export interface BaleUpdate {
  update_id: number;
  message?: BaleMessage;
  edited_message?: BaleMessage;
  callback_query?: unknown;
}

export interface BaleWebhookInfo {
  url: string;
}

export interface BaleResponse<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export type BaleErrorKind =
  | "unauthorized"
  | "rate_limit"
  | "timeout"
  | "network"
  | "api"
  | "invalid_response";

export class BaleApiError extends Error {
  constructor(
    message: string,
    public kind: BaleErrorKind,
    public errorCode?: number,
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "BaleApiError";
  }
}

export interface BaleClientOptions {
  token: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
}

const DEFAULT_BASE = "https://tapi.bale.ai";
const DEFAULT_TIMEOUT = 20000;

/** Test transport is explicit and loopback-only; no user-controlled token destination. */
function baleBaseUrl(): string {
  const mock = process.env.BALE_TEST_BASE_URL;
  if (!mock) return DEFAULT_BASE;
  const url = new URL(mock);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("BALE_TEST_BASE_URL must be a loopback HTTP URL");
  }
  return url.origin;
}

export class BaleClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly maxAttempts: number;

  constructor(options: BaleClientOptions) {
    if (!options.token) throw new BaleApiError("bot token is empty", "unauthorized");
    this.token = options.token;
    this.baseUrl = (options.baseUrl ?? baleBaseUrl()).replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  /** URL never leaks into logs or error messages — see #sanitize. */
  endpoint(method: BaleMethod): string {
    return `${this.baseUrl}/bot${this.token}/${method}`;
  }

  private sanitize(text: string): string {
    return text.split(this.token).join("[redacted]");
  }

  private async call<T>(
    method: BaleMethod,
    body: Record<string, unknown>,
    opts: { timeoutMs?: number } = {},
  ): Promise<T> {
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    let lastError: BaleApiError | null = null;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await this.fetchImpl(this.endpoint(method), {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
        const text = await res.text();
        let parsed: BaleResponse<T>;
        try {
          parsed = JSON.parse(text) as BaleResponse<T>;
        } catch {
          throw new BaleApiError("پاسخ نامعتبر از بازو", "invalid_response");
        }
        if (!parsed || typeof parsed.ok !== "boolean") {
          throw new BaleApiError("پاسخ نامعتبر از بازو", "invalid_response");
        }
        if (parsed.ok) return parsed.result as T;

        const errorCode = parsed.error_code;
        const retryAfter = parsed.parameters?.retry_after;
        if (errorCode === 401 || errorCode === 403) {
          throw new BaleApiError(
            this.sanitize(parsed.description ?? "unauthorized"),
            "unauthorized",
            errorCode,
          );
        }
        if (errorCode === 429) {
          const err = new BaleApiError(
            this.sanitize(parsed.description ?? "rate limited"),
            "rate_limit",
            errorCode,
            retryAfter,
          );
          if (attempt < this.maxAttempts) {
            lastError = err;
            await sleep(backoffMs(attempt, retryAfter));
            continue;
          }
          throw err;
        }
        if (method !== "sendMessage" && typeof errorCode === "number" && errorCode >= 500 && attempt < this.maxAttempts) {
          lastError = new BaleApiError(
            this.sanitize(parsed.description ?? "server error"),
            "api",
            errorCode,
          );
          await sleep(backoffMs(attempt));
          continue;
        }
        throw new BaleApiError(
          this.sanitize(parsed.description ?? "خطای بازو"),
          "api",
          errorCode,
          retryAfter,
        );
      } catch (err) {
        if (err instanceof BaleApiError) {
          if (err.kind === "timeout" || err.kind === "network") {
            lastError = err;
            if (method !== "sendMessage" && attempt < this.maxAttempts) {
              await sleep(backoffMs(attempt));
              continue;
            }
          }
          throw err;
        }
        const isAbort = err instanceof Error && err.name === "AbortError";
        const wrapped = isAbort
          ? new BaleApiError("مهلت درخواست بازو تمام شد", "timeout")
          : new BaleApiError(
              this.sanitize(err instanceof Error ? err.message : "network error"),
              "network",
            );
        lastError = wrapped;
        if (method !== "sendMessage" && attempt < this.maxAttempts) {
          await sleep(backoffMs(attempt));
          continue;
        }
        throw wrapped;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new BaleApiError("خطای ناشناخته", "network");
  }

  getMe(): Promise<BaleUser> {
    return this.call<BaleUser>("getMe", {});
  }

  getUpdates(opts: { offset?: number; limit?: number; timeout?: number } = {}): Promise<BaleUpdate[]> {
    // HTTP timeout must be slightly longer than the long-poll timeout.
    const poll = opts.timeout ?? 0;
    return this.call<BaleUpdate[]>(
      "getUpdates",
      { offset: opts.offset, limit: opts.limit ?? 100, timeout: poll },
      { timeoutMs: poll > 0 ? poll * 1000 + 10000 : this.timeoutMs },
    );
  }

  setWebhook(url: string): Promise<true> {
    return this.call<true>("setWebhook", { url });
  }

  deleteWebhook(): Promise<true> {
    return this.call<true>("deleteWebhook", {});
  }

  getWebhookInfo(): Promise<BaleWebhookInfo> {
    return this.call<BaleWebhookInfo>("getWebhookInfo", {});
  }

  sendMessage(
    chatId: number,
    text: string,
    extra: Record<string, unknown> = {},
  ): Promise<BaleMessage> {
    return this.call<BaleMessage>("sendMessage", { chat_id: chatId, text, ...extra });
  }

  sendChatAction(chatId: number, action = "typing"): Promise<true> {
    return this.call<true>("sendChatAction", { chat_id: chatId, action });
  }
}

function backoffMs(attempt: number, retryAfter?: number): number {
  if (retryAfter && retryAfter > 0) return Math.min(retryAfter * 1000, 30000);
  const base = Math.min(500 * 2 ** (attempt - 1), 8000);
  return base + Math.floor(Math.random() * 250); // jitter
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Human readable, token-free description of a Bale failure for the admin UI. */
export function describeBaleError(err: unknown): string {
  if (err instanceof BaleApiError) {
    switch (err.kind) {
      case "unauthorized":
        return "توکن بازو معتبر نیست یا باطل شده است.";
      case "rate_limit":
        return `محدودیت نرخ ارسال بله${err.retryAfter ? ` (بازیابی تا ${err.retryAfter} ثانیه)` : ""}.`;
      case "timeout":
        return "مهلت ارتباط با سرور بله تمام شد.";
      case "network":
        return "ارتباط با سرور بله برقرار نشد.";
      case "invalid_response":
        return "پاسخ نامعتبر از سرور بله دریافت شد.";
      default:
        return `خطای بله: ${err.message}`;
    }
  }
  return "خطای ناشناخته در ارتباط با بله.";
}
