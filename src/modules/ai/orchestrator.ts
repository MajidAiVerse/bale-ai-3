import { and, desc, eq, lte } from "drizzle-orm";
import { db } from "@/db";
import { conversations, messages } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { sha256 } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import {
  AiError,
  describeAiError,
  OpenAICompatibleProvider,
  type AiProvider,
  type ChatMessage,
  type GenerateOptions,
  type ModelInfo,
  type StreamChunk,
  type TestResult,
} from "@/modules/ai/provider";

/**
 * Single entry point for every model call in the product.
 * Web chat and the Bale worker both go through this class, so the AI logic
 * exists exactly once.
 */
export class AiOrchestrator {
  private cached: { key: string; provider: AiProvider } | null = null;

  private async buildProvider(): Promise<AiProvider> {
    const { ai } = await getSettings();
    if (!ai.configured || !ai.baseUrl || !ai.apiKey || !ai.model) {
      throw new AiError("هوش مصنوعی هنوز تنظیم نشده است.", "invalid");
    }
    const key = sha256(JSON.stringify([ai.baseUrl, ai.model, ai.apiKey, ai.temperature, ai.maxTokens, ai.requestTimeout, ai.displayName]));
    if (this.cached?.key === key) return this.cached.provider;
    const provider = new OpenAICompatibleProvider({
      baseUrl: ai.baseUrl,
      apiKey: ai.apiKey,
      model: ai.model,
      displayName: ai.displayName,
      temperature: ai.temperature,
      maxTokens: ai.maxTokens,
      requestTimeout: ai.requestTimeout,
    });
    this.cached = { key, provider };
    return provider;
  }

  /** Cache invalidation hook — called whenever settings change. */
  invalidate(): void {
    this.cached = null;
  }

  async isConfigured(): Promise<boolean> {
    const { ai } = await getSettings();
    return ai.configured;
  }

  async testConnection(): Promise<TestResult> {
    const { ai } = await getSettings();
    if (!ai.configured) {
      return {
        ok: false,
        latencyMs: 0,
        error: "تنظیمات هوش مصنوعی کامل نیست (Base URL، API Key و Model لازم است).",
      };
    }
    try {
      const provider = await this.buildProvider();
      return await provider.testConnection();
    } catch (err) {
      return { ok: false, latencyMs: 0, error: describeAiError(err) };
    }
  }

  /**
   * Builds the context window: system prompt + last N messages of THIS
   * conversation only. Contexts are never shared between users or channels.
   */
  async buildMessages(
    conversationId: string,
    userContent?: string,
    through?: Date,
  ): Promise<ChatMessage[]> {
    const settings = await getSettings();
    const limit = Math.max(
      1,
      Math.min(settings.ai.maxContextMessages || settings.app.contextMessages, 100),
    );
    const rows = await db
      .select()
      .from(messages)
      .where(through ? and(eq(messages.conversationId, conversationId), lte(messages.createdAt, through)) : eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(limit + 1);

    const history = rows
      .slice()
      .reverse()
      .filter((m) => m.status !== "FAILED")
      .map((m) => ({
        role: (m.direction === "in" ? "user" : "assistant") as "user" | "assistant",
        content: m.content,
      }));

    const out: ChatMessage[] = [];
    const system = settings.ai.systemPrompt?.trim() || settings.app.welcomeText;
    if (system) out.push({ role: "system", content: system });
    out.push(...history);
    if (userContent) {
      // drop a trailing echo of the same user text if it was already persisted
      if (out[out.length - 1]?.role === "user" && out[out.length - 1]?.content === userContent) {
        out.pop();
      }
      out.push({ role: "user", content: userContent });
    }
    return out;
  }

  private async options(conversationId: string, userContent: string, through?: Date): Promise<GenerateOptions> {
    const { ai } = await getSettings();
    return {
      messages: await this.buildMessages(conversationId, userContent, through),
      temperature: ai.temperature,
      maxTokens: ai.maxTokens,
      timeoutMs: ai.requestTimeout,
    };
  }

  async generateReply(
    conversationId: string,
    userContent: string,
    signal?: AbortSignal,
    through?: Date,
  ): Promise<string> {
    const provider = await this.buildProvider();
    const opts = await this.options(conversationId, userContent, through);
    opts.signal = signal;
    try {
      return await provider.generateReply(opts);
    } catch (err) {
      logger.warn("orchestrator_generate_failed", { error: describeAiError(err) });
      throw err;
    }
  }

  async *streamReply(
    conversationId: string,
    userContent: string,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamChunk> {
    const provider = await this.buildProvider();
    const opts = await this.options(conversationId, userContent);
    opts.signal = signal;
    yield* provider.streamReply(opts);
  }

  async getModelInfo(): Promise<ModelInfo | null> {
    try {
      const provider = await this.buildProvider();
      return provider.getModelInfo();
    } catch {
      return null;
    }
  }
}

export const orchestrator = new AiOrchestrator();

export function userFacingAiError(err: unknown): string {
  if (err instanceof AiError && err.message.includes("تنظیم نشده"))
    return "هوش مصنوعی هنوز تنظیم نشده است؛ لطفاً با مدیر تماس بگیرید.";
  if (err instanceof AiError && err.kind === "timeout")
    return "پاسخ‌گویی بیش از حد طول کشید؛ لطفاً دوباره تلاش کنید.";
  if (err instanceof AiError && err.kind === "rate_limit")
    return "ظرفیت سرویس هوش مصنوعی پر است؛ کمی بعد دوباره تلاش کنید.";
  if (err instanceof AiError && (err.kind === "auth" || err.kind === "server" || err.kind === "network"))
    return "در حال حاضر امکان دریافت پاسخ وجود ندارد؛ پیام شما ذخیره شد و بعداً قابل تلاش مجدد است.";
  return "دریافت پاسخ با مشکل مواجه شد؛ لطفاً دوباره تلاش کنید.";
}

export async function conversationExists(id: string, userId?: string): Promise<boolean> {
  const rows = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      userId
        ? and(eq(conversations.id, id), eq(conversations.userId, userId))
        : eq(conversations.id, id),
    )
    .limit(1);
  return rows.length > 0;
}
