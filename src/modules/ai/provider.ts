/**
 * AI Provider abstraction. Nothing outside this module (and the orchestrator)
 * talks to a model endpoint, so swapping the engine never touches chat logic.
 *
 * The first and only adapter shipped is an OpenAI-compatible Chat Completions
 * client driven entirely by admin-supplied baseUrl / apiKey / model.
 * No "Bale AI" inference endpoint is invented: if Bale publishes an official,
 * documented Inference API later it arrives as a new adapter implementing
 * this same interface.
 */
import { logger } from "@/lib/logger";

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  displayName?: string;
  temperature?: number;
  maxTokens?: number;
  requestTimeout?: number;
}

export interface GenerateOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface StreamChunk {
  delta: string;
}

export interface ModelInfo {
  model: string;
  provider: string;
  contextMessages: number;
}

export interface TestResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  error?: string;
}

export type AiErrorKind = "auth" | "rate_limit" | "server" | "timeout" | "network" | "invalid";

export class AiError extends Error {
  constructor(
    message: string,
    public kind: AiErrorKind,
    public status?: number,
    public retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AiError";
  }
}

/** Circuit breaker: after N consecutive failures the provider is skipped briefly. */
class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  constructor(
    private readonly threshold = 5,
    private readonly coolDownMs = 30000,
  ) {}
  get open(): boolean {
    return this.openedAt > 0 && Date.now() - this.openedAt < this.coolDownMs;
  }
  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = 0;
  }
  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) this.openedAt = Date.now();
  }
  reset(): void {
    this.failures = 0;
    this.openedAt = 0;
  }
}

export interface AiProvider {
  readonly id: string;
  testConnection(): Promise<TestResult>;
  generateReply(opts: GenerateOptions): Promise<string>;
  streamReply(opts: GenerateOptions): AsyncGenerator<StreamChunk>;
  getModelInfo(): ModelInfo;
}

export class OpenAICompatibleProvider implements AiProvider {
  readonly id = "openai-compatible";
  private readonly breaker = new CircuitBreaker();
  private readonly maxAttempts = 3;

  constructor(private readonly config: ProviderConfig) {}

  getModelInfo(): ModelInfo {
    return {
      model: this.config.model,
      provider: this.config.displayName ?? "OpenAI-compatible",
      contextMessages: 0,
    };
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };
    if (this.config.apiKey) h.authorization = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private endpoint(): string {
    const base = this.config.baseUrl.replace(/\/$/, "");
    return `${base}/chat/completions`;
  }

  private classify(status: number, retryAfterHeader: string | null, body: string): AiError {
    const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : undefined;
    if (status === 401 || status === 403)
      return new AiError("کلید دسترسی معتبر نیست", "auth", status);
    if (status === 429)
      return new AiError("سرویس هوش مصنوعی محدودیت نرخ دارد", "rate_limit", status, retryAfterMs);
    if (status >= 500) return new AiError("سرویس هوش مصنوعی موقتاً در دسترس نیست", "server", status);
    void body;
    logger.warn("ai_provider_client_error", { status });
    return new AiError("پاسخ نامعتبر از سرویس هوش مصنوعی", "invalid", status);
  }

  private async post(payload: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort);
    if (signal?.aborted) controller.abort();
    try {
      return await fetch(this.endpoint(), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
      });
    } catch (err) {
      if (signal?.aborted) throw new AiError("پاسخ‌گویی متوقف شد", "timeout");
      if (err instanceof Error && err.name === "AbortError")
        throw new AiError("مهلت درخواست هوش مصنوعی تمام شد", "timeout");
      throw new AiError("ارتباط با سرویس هوش مصنوعی برقرار نشد", "network");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let last: AiError | null = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const result = await fn();
        this.breaker.recordSuccess();
        return result;
      } catch (err) {
        const aiErr =
          err instanceof AiError
            ? err
            : new AiError("خطای ناشناخته", "network");
        last = aiErr;
        const retryable =
          aiErr.kind === "rate_limit" ||
          aiErr.kind === "server" ||
          aiErr.kind === "network";
        if (!retryable || attempt === this.maxAttempts) {
          this.breaker.recordFailure();
          throw aiErr;
        }
        const base = Math.min(400 * 2 ** (attempt - 1), 6000);
        const delay = aiErr.retryAfterMs ?? base + Math.floor(Math.random() * 300);
        await new Promise((r) => setTimeout(r, Math.min(delay, 20000)));
      }
    }
    this.breaker.recordFailure();
    throw last ?? new AiError("خطای ناشناخته", "network");
  }

  private assertAvailable(): void {
    if (this.breaker.open)
      throw new AiError("سرویس هوش مصنوعی موقتاً غیرفعال است (محافظ مدار)", "server", 503);
  }

  async testConnection(): Promise<TestResult> {
    const started = Date.now();
    const payload = {
      model: this.config.model,
      messages: [{ role: "user", content: "ping" }],
      max_tokens: 1,
      stream: false,
    };
    try {
      const res = await this.post(payload, Math.min(this.config.requestTimeout ?? 45000, 20000));
      const latencyMs = Date.now() - started;
      if (!res.ok) throw this.classify(res.status, res.headers.get("retry-after"), "");
      const data = (await res.json()) as { model?: string; choices?: unknown[] };
      if (!Array.isArray(data.choices)) {
        return { ok: false, latencyMs, error: "پاسخ آزمایشی ساختار مورد انتظار را نداشت." };
      }
      this.breaker.reset();
      return { ok: true, latencyMs, model: data.model ?? this.config.model };
    } catch (err) {
      const latencyMs = Date.now() - started;
      return { ok: false, latencyMs, error: describeAiError(err) };
    }
  }

  private buildPayload(opts: GenerateOptions) {
    return {
      model: this.config.model,
      messages: opts.messages,
      temperature: opts.temperature ?? this.config.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? this.config.maxTokens ?? 1024,
      stream: false,
    };
  }

  async generateReply(opts: GenerateOptions): Promise<string> {
    this.assertAvailable();
    const timeoutMs = opts.timeoutMs ?? this.config.requestTimeout ?? 45000;
    return this.withRetry(async () => {
      const res = await this.post(this.buildPayload(opts), timeoutMs, opts.signal);
      if (!res.ok) throw this.classify(res.status, res.headers.get("retry-after"), "");
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== "string")
        throw new AiError("سرویس هوش مصنوعی متنی برنگرداند", "invalid");
      return content;
    });
  }

  async *streamReply(opts: GenerateOptions): AsyncGenerator<StreamChunk> {
    this.assertAvailable();
    const timeoutMs = opts.timeoutMs ?? this.config.requestTimeout ?? 45000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onAbort);
    if (opts.signal?.aborted) controller.abort();
    try {
      const res = await fetch(this.endpoint(), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ ...this.buildPayload(opts), stream: true }),
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        throw this.classify(res.status, res.headers.get("retry-after"), text);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (data === "[DONE]") return;
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) yield { delta };
          } catch {
            /* ignore malformed keep-alive frames */
          }
        }
      }
      this.breaker.recordSuccess();
    } catch (err) {
      if (err instanceof AiError) {
        this.breaker.recordFailure();
        throw err;
      }
      this.breaker.recordFailure();
      if (err instanceof Error && err.name === "AbortError")
        throw new AiError("پاسخ‌گویی متوقف شد", "timeout");
      throw new AiError("ارتباط با سرویس هوش مصنوعی برقرار نشد", "network");
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }
}

export function describeAiError(err: unknown): string {
  if (err instanceof AiError) {
    switch (err.kind) {
      case "auth":
        return "کلید دسترسی (API Key) معتبر نیست.";
      case "rate_limit":
        return "سرویس هوش مصنوعی محدودیت نرخ دارد؛ کمی بعد دوباره تلاش کنید.";
      case "timeout":
        return "مهلت دریافت پاسخ تمام شد.";
      case "network":
        return "به آدرس سرویس هوش مصنوعی دسترسی نشد.";
      case "server":
        return "سرویس هوش مصنوعی موقتاً از کار افتاده است.";
      default:
        return "پاسخ نامعتبر از سرویس هوش مصنوعی دریافت شد.";
    }
  }
  return "خطای ناشناخته در پاسخ‌گویی.";
}

export { CircuitBreaker };
