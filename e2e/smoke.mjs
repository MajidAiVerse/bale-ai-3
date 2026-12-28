/**
 * End-to-end smoke test (no browser, no real API keys).
 *
 *   node e2e/smoke.mjs [baseUrl]
 *
 * Boots a mock OpenAI-compatible server locally, then walks the real product
 * path: setup wizard → AI config + test → bale token → activation → login →
 * create conversation → get an AI reply → access control → health → webhook
 * secret rejection. Nothing here needs a real AI key or a real Bale token.
 */
import http from "node:http";

const BASE = (process.argv[2] || process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const MOCK_PORT = 9099;
const results = [];
let cookie = "";
let hookPath = "";
const sent = [];
const prompts = [];
let pollUpdates = [];
const goodToken = "999999:STAGE_MOCK_TOKEN";
let pollingRequests = 0;
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(test, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (test()) return true; await sleep(250); }
  return false;
}


function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function call(path, { method = "GET", body, raw = false } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text };
}

// ------------------------------------------------------------ mock provider
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    const parsed = body ? JSON.parse(body) : {};
    if (req.url.startsWith("/bot")) {
      const match = req.url.match(/^\/bot([^/]+)\/([^/]+)$/);
      const reply = (result) => res.end(JSON.stringify({ok:true,result}));
      if (match?.[1] !== goodToken) {
        res.statusCode = 401;
        return res.end(JSON.stringify({ok:false,error_code:401,description:"Unauthorized"}));
      }
      switch (match[2]) {
        case "getMe": return reply({id: 42, is_bot: true, first_name: "StageBot", username:"stage_bot"});
        case "setWebhook": hookPath = new URL(parsed.url).pathname; return reply(true);
        case "getWebhookInfo": return reply({url: hookPath ? "https://stage.example.invalid"+hookPath : ""});
        case "deleteWebhook": hookPath = ""; return reply(true);
        case "sendChatAction": return reply(true);
        case "sendMessage": sent.push(parsed); return reply({message_id:sent.length,chat:{id:parsed.chat_id},text:parsed.text});
        case "getUpdates": pollingRequests++; return reply(pollUpdates.filter(x=>x.update_id >= (parsed.offset??0)));
        default: res.statusCode = 404; return res.end(JSON.stringify({ok:false,error_code:404}));
      }
    }
    if (!req.url.includes("/chat/completions")) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    if (parsed.stream) {
      res.setHeader("content-type", "text/event-stream");
      res.write('data: {"choices":[{"delta":{"content":"پاسخ جریانی"}}]}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    const prompt = parsed.messages?.at(-1)?.content || "";
    prompts.push(prompt);
    res.end(
      JSON.stringify({
        model: parsed.model || "mock-model",
        choices: [{ message: { content: "این یک پاسخ آزمون از مدل فرضی است. " + prompt } }],
      }),
    );
  });
});

async function main() {
  await new Promise((r) => mock.listen(MOCK_PORT, "127.0.0.1", r));

  try {
    // 1. fresh install -------------------------------------------------
    let r = await call("/api/setup");
    check("setup status reachable", r.status === 200, `status=${r.status}`);
    const fresh = r.json?.adminExists === false;
    check("no admin yet (fresh install)", fresh, `adminExists=${r.json?.adminExists}`);

    // 2. bootstrap guard: other actions must fail before the first admin
    const guard = await call("/api/setup", { method: "POST", body: { action: "save-ai", data: {} } });
    check("setup guarded before first admin", guard.status === 401, `status=${guard.status}`);

    // 3. create the first admin ---------------------------------------
    r = await call("/api/setup", {
      method: "POST",
      body: { action: "create-admin", data: { name: "مدیر آزمایشی", email: "admin@example.com", password: "StrongPassw0rd!" } },
    });
    check("first admin created", r.status === 200 && r.json?.ok, `status=${r.status}`);
    check("founder session issued", cookie.length > 0);

    // 4. AI configuration + test connection ----------------------------
    r = await call("/api/setup", {
      method: "POST",
      body: {
        action: "save-ai",
        data: {
          baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`,
          apiKey: "sk-test-key-should-never-leak",
          model: "mock-model",
          systemPrompt: "تو دستیار فارسی هستی.",
          temperature: 0.4,
          maxTokens: 512,
          requestTimeout: 10000,
          maxContextMessages: 8,
        },
      },
    });
    check("ai settings saved", r.status === 200 && r.json?.ok, `status=${r.status}`);

    r = await call("/api/setup", { method: "POST", body: { action: "test-ai" } });
    check("ai test connection ok", r.json?.ok === true, `latency=${r.json?.latencyMs}ms`);

    // 5. API key must never come back ----------------------------------
    r = await call("/api/setup");
    const blob = JSON.stringify(r.json);
    check("api key never returned to browser", !blob.includes("sk-test-key-should-leak") && !blob.includes("sk-test-key"), "masked only");

    // 6. bale token ----------------------------------------------------
    r = await call("/api/setup", {
      method: "POST",
      body: { action: "save-bale", data: { token: "999999:FAKE_TOKEN_FOR_E2E", mode: "webhook" } },
    });
    check("bale token saved", r.status === 200 && r.json?.ok, `status=${r.status}`);

    r = await call("/api/setup", { method: "POST", body: { action: "test-bale" } });
    check("bale test fails safely (no real network)", r.json?.ok === false, String(r.json?.error || "").slice(0, 60));
    check("bale error does not leak the token", !JSON.stringify(r.json).includes("FAKE_TOKEN_FOR_E2E"));

    // 7. activation must NOT be READY while bale is unreachable --------
    r = await call("/api/setup", { method: "POST", body: { action: "activate" } });
    check("activation blocked without a working bale link", r.json?.ok === false, String(r.json?.error || "").slice(0, 70));
    check("activation response leaks no token", !JSON.stringify(r.json).includes("FAKE_TOKEN_FOR_E2E"));

    // 8. bot token alone must not make the system READY ----------------
    r = await call("/api/setup");
    check("system reports ai configured", r.json?.ai?.configured === true);
    check("system is not READY", r.json?.status !== "READY", `status=${r.json?.status}`);

    // 9. login ---------------------------------------------------------
    cookie = "";
    r = await call("/api/auth", { method: "POST", body: { action: "login", email: "admin@example.com", password: "StrongPassw0rd!" } });
    check("admin login", r.status === 200 && r.json?.user?.role === "ADMIN", `status=${r.status}`);

    r = await call("/api/auth", { method: "POST", body: { action: "login", email: "admin@example.com", password: "wrong-password" } });
    check("wrong password rejected", r.status === 401, `status=${r.status}`);

    // 10. conversation + AI reply --------------------------------------
    r = await call("/api/conversations", { method: "POST", body: { title: "گفتگوی آزمون" } });
    const convId = r.json?.conversation?.id;
    check("conversation created", r.status === 201 && Boolean(convId), `id=${convId}`);

    r = await call(`/api/conversations/${convId}/messages`, {
      method: "POST",
      body: { content: "سلام، اولین پیام من است.", stream: false },
    });
    check(
      "ai reply returned in web chat",
      r.status === 200 && r.json?.reply?.content?.includes("پاسخ آزمون"),
      String(r.json?.reply?.content || r.json?.error || "").slice(0, 60),
    );

    r = await call(`/api/conversations/${convId}/messages?limit=10`);
    check("history persisted", r.json?.messages?.length === 2, `count=${r.json?.messages?.length}`);

    // 11. access control: a second user must not read this conversation --
    r = await call("/api/admin/users", {
      method: "POST",
      body: { name: "کاربر دوم", email: "user2@example.com", password: "AnotherPassw0rd!" },
    });
    check("admin created a second user", r.status === 201, `status=${r.status}`);

    cookie = "";
    r = await call("/api/auth", { method: "POST", body: { action: "login", email: "user2@example.com", password: "AnotherPassw0rd!" } });
    check("second user login", r.status === 200, `status=${r.status}`);

    r = await call(`/api/conversations/${convId}`);
    check("other user cannot read a foreign conversation", r.status === 403 || r.status === 404, `status=${r.status}`);

    r = await call("/api/admin/settings");
    check("other user cannot read admin settings", r.status === 403 || r.status === 401, `status=${r.status}`);

    r = await call("/api/conversations");
    check("other user sees only their own list", Array.isArray(r.json?.conversations) && r.json.conversations.length === 0, `count=${r.json?.conversations?.length}`);

    // 12. back to admin: admin surfaces ---------------------------------
    cookie = "";
    await call("/api/auth", { method: "POST", body: { action: "login", email: "admin@example.com", password: "StrongPassw0rd!" } });
    r = await call("/api/admin/audit");
    check("audit log readable by admin", r.status === 200 && Array.isArray(r.json?.entries), `entries=${r.json?.entries?.length}`);
    check("audit never contains a secret", !JSON.stringify(r.json).includes("FAKE_TOKEN_FOR_E2E"));

    r = await call("/api/admin/jobs");
    check("jobs endpoint readable", r.status === 200);

    // 13. health / ready -------------------------------------------------
    const health = await fetch(`${BASE}/api/health`);
    check("health endpoint", health.status === 200, `status=${health.status}`);
    const ready = await fetch(`${BASE}/api/ready`);
    check("ready endpoint answers", ready.status === 200 || ready.status === 503, `status=${ready.status}`);

    // 14. webhook secret rejection ---------------------------------------
    const wrong = await fetch(`${BASE}/api/bale/webhook/${"0".repeat(64)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: 1 }),
    });
    check("webhook rejects a wrong secret with 404", wrong.status === 404, `status=${wrong.status}`);

    const noSecret = await fetch(`${BASE}/api/bale/webhook`, { method: "POST" });
    check("webhook path without secret is not routable", noSecret.status === 404, `status=${noSecret.status}`);

    // 15. Full Bale webhook + worker + outbox path with a local mock.
    r = await call("/api/setup", {method:"POST",body:{action:"save-bale",data:{token:goodToken,mode:"webhook"}}});
    check("mock Bale settings saved", r.json?.ok === true);
    r = await call("/api/setup", {method:"POST",body:{action:"activate"}});
    check("activation verifies AI and matching webhook", r.json?.ok === true && hookPath.startsWith("/api/bale/webhook/"), String(r.json?.error??""));
    const update = (id,text) => ({update_id:id,message:{message_id:id,date:Math.floor(Date.now()/1000),from:{id:340,first_name:"Stage"},chat:{id:340,type:"private"},text}});
    async function webhook(u) {
      return fetch(BASE+hookPath,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(u)});
    }
    if (hookPath) {
      const first=update(401,"آزمون بله شماره یک"), second=update(402,"آزمون بله شماره دو");
      const receipts=await Promise.all([webhook(first),webhook(first),webhook(second)]);
      check("webhook accepts duplicate/concurrent delivery",receipts.every(r=>r.status===200));
      check("worker sends both distinct messages", await waitFor(()=>sent.length===2), "sent="+sent.length);
      check("duplicate update produces exactly one AI call", prompts.filter(x=>x===first.message.text).length===1);
      check("correct replies, no placeholder",sent.length===2 && sent.every(x=>x.chat_id===340 && x.text.includes("پاسخ آزمون"))
        && sent.some(x=>x.text.includes(first.message.text)) && sent.some(x=>x.text.includes(second.message.text)));
      // switch to polling; the existing cursor belongs to the same bot.
      r=await call("/api/setup",{method:"POST",body:{action:"save-bale",data:{mode:"polling"}}});
      r=await call("/api/setup",{method:"POST",body:{action:"activate"}});
      check("polling activation removes webhook",r.json?.ok===true && hookPath==="");
      pollUpdates=[update(403,"آزمون دریافت polling")];
      check("polling works without Redis",await waitFor(()=>sent.length===3), "polls="+pollingRequests+", sent="+sent.length);
      check("polling answer delivered exactly once",sent.filter(x=>x.text.includes("آزمون دریافت polling")).length===1);
      const readyAfter=await fetch(BASE+"/api/ready");
      check("ready after actual end-to-end activation",readyAfter.status===200);
    }

    // 15. security headers ------------------------------------------------
    const home = await fetch(`${BASE}/login`);
    check("security headers present", home.headers.get("x-content-type-options") === "nosniff" && Boolean(home.headers.get("content-security-policy")));
  } finally {
    mock.close();
  }

  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("failed:", failed.map((f) => f.name).join(" | "));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
