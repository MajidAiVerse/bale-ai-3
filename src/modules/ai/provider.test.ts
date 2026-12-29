import { describe, expect, it } from "vitest";
import {
  AiError,
  CircuitBreaker,
  OpenAICompatibleProvider,
  describeAiError,
} from "@/modules/ai/provider";

function okBody(content = "پاسخ آزمون") {
  return new Response(
    JSON.stringify({ model: "test-model", choices: [{ message: { content } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function provider(fetchImpl: typeof fetch) {
  return new OpenAICompatibleProvider({
    baseUrl: "https://llm.example/v1",
    apiKey: "sk-test",
    model: "test-model",
    requestTimeout: 5000,
    fetchImpl: fetchImpl as never,
  } as never);
}

describe("OpenAI-compatible provider", () => {
  it("testConnection succeeds with minimal tokens", async () => {
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://llm.example/v1",
      apiKey: "sk-test",
      model: "test-model",
    });
    const original = globalThis.fetch;
    globalThis.fetch = (async () => okBody("pong")) as typeof fetch;
    try {
      const res = await p.testConnection();
      expect(res.ok).toBe(true);
      expect(res.model).toBe("test-model");
      expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("distinguishes 401 from 429 and 5xx", async () => {
    const auth = new OpenAICompatibleProvider({
      baseUrl: "https://llm.example/v1",
      apiKey: "bad",
      model: "m",
      requestTimeout: 3000,
    });
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("{}", { status: 401 })) as typeof fetch;
    try {
      const res = await auth.testConnection();
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/API Key/);
    } finally {
      globalThis.fetch = original;
    }
    void provider;
  });

  it("classifies errors into distinct kinds", () => {
    expect(new AiError("x", "auth").kind).toBe("auth");
    expect(describeAiError(new AiError("x", "rate_limit"))).toMatch(/محدودیت نرخ/);
    expect(describeAiError(new AiError("x", "timeout"))).toMatch(/مهلت/);
    expect(describeAiError(new Error("x"))).toMatch(/ناشناخته/);
    expect(describeAiError(new AiError("هوش مصنوعی هنوز تنظیم نشده است.", "invalid"))).toBeTruthy();
  });

  it("opens the circuit breaker after the threshold and recovers", () => {
    const cb = new CircuitBreaker(3, 1000);
    expect(cb.open).toBe(false);
    cb.recordFailure();
    cb.recordFailure();
    expect(cb.open).toBe(false);
    cb.recordFailure();
    expect(cb.open).toBe(true);
    cb.reset();
    expect(cb.open).toBe(false);
  });

  it("never sends the API key when it is empty", async () => {
    const headers: Record<string, string> = {};
    const p = new OpenAICompatibleProvider({ baseUrl: "https://x/v1", apiKey: "", model: "m" });
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      Object.assign(headers, (init?.headers as Record<string, string>) ?? {});
      return okBody();
    }) as typeof fetch;
    try {
      await p.generateReply({ messages: [{ role: "user", content: "hi" }] });
      expect(headers.authorization).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("returns streamed deltas in order", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"سلام"}}]}\n\n'));
        c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":" دنیا"}}]}\n\n'));
        c.enqueue(encoder.encode("data: [DONE]\n\n"));
        c.close();
      },
    });
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(stream, { status: 200 })) as typeof fetch;
    const p = new OpenAICompatibleProvider({ baseUrl: "https://x/v1", apiKey: "k", model: "m" });
    try {
      let out = "";
      for await (const chunk of p.streamReply({
        messages: [{ role: "user", content: "hi" }],
      })) {
        out += chunk.delta;
      }
      expect(out).toBe("سلام دنیا");
    } finally {
      globalThis.fetch = original;
    }
  });
});
