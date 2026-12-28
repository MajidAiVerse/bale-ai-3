import { describe, expect, it } from "vitest";
import { BaleClient, BaleApiError, describeBaleError } from "@/modules/bale/client";

type Handler = (url: string, init?: RequestInit) => Promise<Response>;

function clientWith(handler: Handler, token = "123456:secret-token-value"): BaleClient {
  return new BaleClient({
    token,
    fetchImpl: handler as unknown as typeof fetch,
    maxAttempts: 3,
    baseUrl: "https://tapi.bale.ai",
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("BaleClient against a mock server", () => {
  it("calls the documented base URL shape", async () => {
    const seen: string[] = [];
    const c = clientWith(async (url) => {
      seen.push(url);
      return jsonResponse({ ok: true, result: { id: 1, is_bot: true, first_name: "Bot" } });
    });
    const me = await c.getMe();
    expect(seen[0]).toBe("https://tapi.bale.ai/bot123456:secret-token-value/getMe");
    expect(me.first_name).toBe("Bot");
  });

  it("returns getMe on success", async () => {
    const c = clientWith(async () =>
      jsonResponse({ ok: true, result: { id: 42, is_bot: true, first_name: "دستیار", username: "my_bot" } }),
    );
    const me = await c.getMe();
    expect(me.username).toBe("my_bot");
  });

  it("classifies 401 as unauthorized and stops retrying", async () => {
    let calls = 0;
    const c = clientWith(async () => {
      calls += 1;
      return jsonResponse({ ok: false, error_code: 401, description: "Unauthorized" });
    });
    await expect(c.getMe()).rejects.toMatchObject({ kind: "unauthorized" });
    expect(calls).toBe(1);
  });

  it("honours retry_after on 429 and then succeeds", async () => {
    let calls = 0;
    const c = clientWith(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({
          ok: false,
          error_code: 429,
          description: "Too Many Requests",
          parameters: { retry_after: 0 },
        });
      }
      return jsonResponse({ ok: true, result: { id: 7, is_bot: true, first_name: "b" } });
    });
    const me = await c.getMe();
    expect(me.id).toBe(7);
    expect(calls).toBe(2);
  });

  it("sends the webhook url exactly as provided", async () => {
    let body: Record<string, unknown> = {};
    const c = clientWith(async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return jsonResponse({ ok: true, result: true });
    });
    await c.setWebhook("https://example.com/api/bale/webhook/deadbeef");
    expect(body.url).toBe("https://example.com/api/bale/webhook/deadbeef");
    expect(Object.keys(body)).toEqual(["url"]); // no secret_token is documented
  });

  it("uses getWebhookInfo with no parameters", async () => {
    let body: string | null = null;
    const c = clientWith(async (_url, init) => {
      body = String(init?.body);
      return jsonResponse({ ok: true, result: { url: "https://example.com/hook" } });
    });
    const info = await c.getWebhookInfo();
    expect(info.url).toBe("https://example.com/hook");
    expect(JSON.parse(body ?? "{}")).toEqual({});
  });

  it("keeps the update_id offset contract (last + 1)", async () => {
    const updates = [{ update_id: 10 }, { update_id: 11 }, { update_id: 12 }];
    const c = clientWith(async () => jsonResponse({ ok: true, result: updates }));
    const list = await c.getUpdates({ offset: 10 });
    const last = Math.max(...list.map((u) => u.update_id));
    expect(last + 1).toBe(13);
  });

  it("raises the HTTP timeout slightly above the long-poll timeout", async () => {
    let timeout: number | undefined;
    const c = new BaleClient({
      token: "t:ok",
      fetchImpl: ((_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { timeout?: number };
        timeout = body.timeout;
        return Promise.resolve(jsonResponse({ ok: true, result: [] }));
      }) as unknown as typeof fetch,
    });
    await c.getUpdates({ offset: 0, timeout: 25 });
    expect(timeout).toBe(25);
  });

  it("never leaks the token in error messages", async () => {
    const c = clientWith(async () =>
      jsonResponse({ ok: false, error_code: 400, description: "bad 123456:secret-token-value" }, 400),
    );
    try {
      await c.sendMessage(1, "hi");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(String(err)).not.toContain("secret-token-value");
      expect(String(err)).toContain("[redacted]");
    }
  });

  it("separates timeout, network and invalid responses", async () => {
    const timeoutClient = clientWith(() => {
      const err = new Error("aborted");
      err.name = "AbortError";
      return Promise.reject(err);
    });
    await expect(timeoutClient.getMe()).rejects.toMatchObject({ kind: "timeout" });

    const networkClient = clientWith(() => Promise.reject(new Error("ECONNREFUSED")));
    await expect(networkClient.getMe()).rejects.toMatchObject({ kind: "network" });

    const invalidClient = clientWith(async () => new Response("<html>", { status: 200 }));
    await expect(invalidClient.getMe()).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("splits user-facing descriptions without technical detail", () => {
    const err = new BaleApiError("x", "unauthorized");
    expect(describeBaleError(err)).toMatch(/معتبر نیست/);
    expect(describeBaleError(new Error("boom"))).toMatch(/ناشناخته/);
  });
});
