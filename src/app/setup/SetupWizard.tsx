"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, Label, Notice, Spinner, Star, StatusPill, type Tone } from "@/components/ui";

type Step = 1 | 2 | 3 | 4 | 5;

interface Status {
  status: string;
  adminExists: boolean;
  prerequisites: {
    database: { ok: boolean; label: string };
    redis: { ok: boolean; configured: boolean; label: string };
    worker: { ok: boolean; ageSeconds: number | null; mode: string };
    baseUrl: { value: string; configured: boolean };
    https: { ok: boolean; value: string; production: boolean };
    environment: string;
  };
  ai: {
    configured: boolean;
    model?: string | null;
    baseUrl?: string | null;
    apiKeyMasked?: string | null;
    systemPrompt?: string | null;
    temperature: number;
    maxTokens: number;
    requestTimeout: number;
    maxContextMessages: number;
  };
  bale: {
    configured: boolean;
    bridgeMode?:boolean; bridgeReady?:boolean;
    mode: string;
    botName?: string | null;
    botUsername?: string | null;
    tokenMasked?: string | null;
  };
  webhook: { state: string; url: string | null };
  app: { appName: string; welcomeText: string };
}

const STEPS: Array<{ n: Step; title: string; sub: string }> = [
  { n: 1, title: "پیش‌نیازها", sub: "پایگاه داده، Redis، کارگر و دامنه" },
  { n: 2, title: "حساب مدیر", sub: "ساخت اولین حساب مدیریتی" },
  { n: 3, title: "موتور پاسخ‌گویی", sub: "AI Provider: آدرس، کلید و مدل" },
  { n: 4, title: "اتصال به بله", sub: "توکن بازو و روش دریافت پیام" },
  { n: 5, title: "فعال‌سازی", sub: "آزمایش نهایی و ثبت وب‌هوک" },
];

async function api(action: string, data?: unknown) {
  const res = await fetch("/api/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, data }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error || "خطای ناشناخته رخ داد.");
  }
  return body;
}

export default function SetupWizard({ adminExists }: { adminExists: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(adminExists ? 3 : 1);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: Tone; text: string } | null>(null);

  // step 2
  const [admin, setAdmin] = useState({ name: "", email: "", password: "" });
  // step 3
  const [ai, setAi] = useState({
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o-mini",
    systemPrompt: "",
    temperature: 0.7,
    maxTokens: 1024,
    requestTimeout: 45000,
    maxContextMessages: 12,
  });
  const [aiTest, setAiTest] = useState<{ ok: boolean; latencyMs?: number; error?: string; model?: string } | null>(null);
  // step 4
  const [bale, setBale] = useState({ token: "", mode: "webhook" as "webhook" | "polling" });
  const [baleTest, setBaleTest] = useState<{ ok: boolean; bot?: { name?: string; username?: string }; error?: string; latencyMs?: number } | null>(null);
  // step 5
  const [activation, setActivation] = useState<{ ok: boolean; steps?: Array<{ key: string; label: string; ok: boolean; detail: string }>; error?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/setup", { cache: "no-store" });
      const body = (await res.json()) as Status;
      setStatus(body);
      if (body.ai?.baseUrl) {
        setAi((prev) => ({
          ...prev,
          baseUrl: body.ai.baseUrl || prev.baseUrl,
          model: body.ai.model || prev.model,
          systemPrompt: body.ai.systemPrompt || "",
          temperature: body.ai.temperature,
          maxTokens: body.ai.maxTokens,
          requestTimeout: body.ai.requestTimeout,
          maxContextMessages: body.ai.maxContextMessages,
        }));
      }
      if (body.bale?.mode) setBale((p) => ({ ...p, mode: body.bale.mode as "webhook" | "polling" }));
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : "خطای ناشناخته" });
    } finally {
      setBusy(false);
    }
  };

  const pre = status?.prerequisites;
  const readyFlags = [
    { key:"ai",label:status?.bale?.bridgeMode?"تیم‌منیجر":"موتور هوش مصنوعی",ok:status?.bale?.bridgeMode?Boolean(status.bale.bridgeReady):Boolean(status?.ai?.configured), detail:status?.bale?.bridgeMode?(status.bale.bridgeReady?"اتصال داخلی تأیید شد":"اتصال داخلی برقرار نیست"):(status?.ai?.configured?status.ai.model||"متصل":"هوش مصنوعی هنوز تنظیم نشده است") },
    { key: "bale", label: "اتصال به بله", ok: Boolean(status?.bale?.configured), detail: status?.bale?.configured ? `@${status.bale.botUsername || "—"}` : "توکن بازو ثبت نشده" },
    { key: "webhook", label: "وب‌هوک", ok: status?.webhook?.state === "active" || status?.bale?.mode === "polling", detail: status?.bale?.mode === "polling" ? "حالت Long Polling" : status?.webhook?.state === "active" ? "فعال" : "ثبت نشده" },
    { key: "worker", label: "کارگر پردازش", ok: Boolean(pre?.worker.ok), detail: pre?.worker.ok ? "سالم" : "در حال اجرا نیست" },
    { key: "db", label: "پایگاه داده", ok: Boolean(pre?.database.ok), detail: pre?.database.ok ? "سالم" : "ناسالم" },
    { key: "redis", label: "Redis", ok: pre?.redis.ok || !pre?.redis.configured, detail: !pre?.redis.configured ? "پیکربندی نشده (اختیاری)" : pre?.redis.ok ? "سالم" : "ناسالم" },
  ];
  const allOk = readyFlags.every((f) => f.ok);

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(0,560px)]">
      {/* ---------- wizard ---------- */}
      <div className="relative flex flex-col px-5 py-8 sm:px-10">
        <div className="pointer-events-none absolute inset-0 shamseh" aria-hidden />

        <header className="relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-turq text-lg font-bold text-white">د</span>
            <div>
              <div className="text-[16px] font-extrabold leading-tight">{status?.app?.appName ?? "دستیار من"}</div>
              <div className="micro text-stone">راه‌اندازی</div>
            </div>
          </div>
          <StatusPill tone={status?.status === "READY" ? "ok" : status?.status === "DEGRADED" ? "warn" : "idle"}>
            {status?.status === "READY" ? "سیستم آماده" : status?.status === "DEGRADED" ? "نیمه‌فعال" : "در حال راه‌اندازی"}
          </StatusPill>
        </header>

        {/* stepper */}
        <ol className="relative mt-8 flex flex-wrap gap-2" aria-label="مراحل راه‌اندازی">
          {STEPS.map((s) => {
            const state = s.n === step ? "current" : s.n < step ? "done" : "todo";
            return (
              <li key={s.n}>
                <button
                  onClick={() => s.n <= step && setStep(s.n)}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                    state === "current"
                      ? "border-turq bg-turq text-white"
                      : state === "done"
                        ? "border-turq/40 bg-turq/10 text-turq"
                        : "border-ink/15 text-stone dark:border-cream/15"
                  }`}
                >
                  <span className="tnum">{s.n}</span>
                  {s.title}
                </button>
              </li>
            );
          })}
        </ol>

        <main className="relative mt-8 flex-1">
          {message ? (
            <div className="mb-5">
              <Notice tone={message.tone}>{message.text}</Notice>
            </div>
          ) : null}

          {/* ---------------- step 1 ---------------- */}
          {step === 1 ? (
            <section className="rise space-y-4">
              <h1 className="text-2xl">پیش‌نیازها را بررسی کنید</h1>
              <p className="text-[14px] text-ink-2 dark:text-cream/70">
                این صفحه وضعیت اجزای سیستم را نشان می‌دهد. هیچ تغییری در کد لازم نیست.
              </p>
              <div className="card divide-y divide-ink/10 dark:divide-cream/10">
                {[
                  { label: "PostgreSQL", ok: Boolean(pre?.database.ok), detail: pre?.database.label ?? "—" },
                  { label: "Redis", ok: pre?.redis.ok || !pre?.redis.configured, detail: pre?.redis.label ?? "—" },
                  { label: "Worker", ok: Boolean(pre?.worker.ok), detail: pre?.worker.ok ? `فعال · حالت ${pre.worker.mode}` : "در حال اجرا نیست؛ دستور npm run worker را اجرا کنید" },
                  { label: "APP_BASE_URL", ok: Boolean(pre?.baseUrl.configured), detail: pre?.baseUrl.value ?? "—" },
                  { label: "HTTPS", ok: pre?.https.ok || pre?.https.production === false, detail: pre?.https.ok ? "دامنه HTTPS است" : "در محیط Production دامنه HTTPS الزامی است" },
                ].map((row) => (
                  <div key={row.label} className="flex items-start gap-3 px-4 py-3.5">
                    <span className="mt-1" style={{ color: row.ok ? "#0E7C7B" : "#C97A0E" }}>
                      <Star size={12} />
                    </span>
                    <div className="flex-1">
                      <div className="text-[14px] font-bold">{row.label}</div>
                      <div className="text-[13px] text-stone">{row.detail}</div>
                    </div>
                    <span className="micro" style={{ color: row.ok ? "#0E7C7B" : "#C97A0E" }}>
                      {row.ok ? "سالم" : "توجه"}
                    </span>
                  </div>
                ))}
              </div>
              <button className="btn btn-primary" onClick={() => setStep(2)} disabled={busy}>
                ادامه
              </button>
            </section>
          ) : null}

          {/* ---------------- step 2 ---------------- */}
          {step === 2 ? (
            <section className="rise space-y-5">
              <h1 className="text-2xl">ساخت حساب مدیر</h1>
              <Notice tone="idle">
                این حساب تنها مدیر سیستم است؛ ایجاد کاربران بعدی از پنل مدیریت انجام می‌شود.
              </Notice>
              <div className="card space-y-4 p-5">
                <Field label="نام و نام خانوادگی">
                  <input className="field" value={admin.name} onChange={(e) => setAdmin({ ...admin, name: e.target.value })} placeholder="مثلاً علی رضایی" />
                </Field>
                <Field label="ایمیل">
                  <input className="field" dir="ltr" type="email" value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} placeholder="admin@example.com" />
                </Field>
                <Field label="رمز عبور قوی" hint="حداقل ۱۰ کاراکتر؛ با Argon2id ذخیره می‌شود.">
                  <input className="field" dir="ltr" type="password" value={admin.password} onChange={(e) => setAdmin({ ...admin, password: e.target.value })} placeholder="••••••••••" />
                </Field>
              </div>
              <div className="flex gap-2">
                <button className="btn btn-ghost" onClick={() => setStep(1)}>بازگشت</button>
                <button
                  className="btn btn-primary"
                  disabled={busy || admin.name.length < 2 || !admin.email.includes("@") || admin.password.length < 10}
                  onClick={() =>
                    run(async () => {
                      await api("create-admin", admin);
                      setMessage({ tone: "ok", text: "حساب مدیر ساخته شد." });
                      await load();
                      setStep(3);
                    })
                  }
                >
                  {busy ? <Spinner /> : null} ساخت حساب مدیر
                </button>
              </div>
            </section>
          ) : null}

          {/* ---------------- step 3 ---------------- */}
          {step === 3 ? (
            <section className="rise space-y-5">
              <h1 className="text-2xl">موتور پاسخ‌گویی</h1>
              {status?.bale?.bridgeMode&&<div className="card p-5 space-y-3"><strong>اتصال به تیم‌منیجر</strong><p>برای بله نیازی به کلید مدل جداگانه نیست.</p><button className="btn btn-primary" disabled={busy} onClick={()=>run(async()=>{const r=await api("test-teammanager-bridge");await load();if(!r.ok)throw Error(r.error);setStep(4);})}>آزمایش اتصال داخلی و ادامه</button></div>}

              <Notice tone="warn">
                {status?.bale?.bridgeMode?"پاسخ پیام‌های بله از تیم‌منیجر دریافت می‌شود. کلید AI جداگانه فقط برای وب‌چت اختیاری است.":"توکن بازو پیام‌ها را منتقل می‌کند؛ برای تولید پاسخ هوشمند، تنظیمات AI نیز لازم است."}
              </Notice>
              <div className="card space-y-4 p-5">
                <Field
                  label="Base URL"
                  hint="آدرس سرویس سازگار با OpenAI، مثلاً https://api.openai.com/v1 — فقط مدیر می‌تواند آن را تغییر دهد."
                >
                  <input className="field" dir="ltr" value={ai.baseUrl} onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })} />
                </Field>
                <Field
                  label="API Key"
                  hint="در پایگاه داده رمزنگاری (AES-256-GCM) می‌شود و هرگز به مرورگر برنمی‌گردد. اگر خالی بگذارید، مقدار قبلی حفظ می‌شود."
                >
                  <input
                    className="field"
                    dir="ltr"
                    type="password"
                    autoComplete="off"
                    placeholder={status?.ai?.apiKeyMasked || "sk-…"}
                    value={ai.apiKey}
                    onChange={(e) => setAi({ ...ai, apiKey: e.target.value })}
                  />
                </Field>
                <Field label="Model" hint="نام مدلی که سرویس شما پشتیبانی می‌کند.">
                  <input className="field" dir="ltr" value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} />
                </Field>
                <Field label="System Prompt" hint="رفتار دستیار را تعیین می‌کند و بعداً از پنل مدیریت هم قابل تغییر است.">
                  <textarea
                    className="field min-h-28"
                    value={ai.systemPrompt}
                    onChange={(e) => setAi({ ...ai, systemPrompt: e.target.value })}
                    placeholder="شما دستیار فارسی سازمان هستید…"
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Temperature">
                    <input className="field tnum" dir="ltr" type="number" step="0.1" min="0" max="2" value={ai.temperature} onChange={(e) => setAi({ ...ai, temperature: Number(e.target.value) })} />
                  </Field>
                  <Field label="Max Tokens">
                    <input className="field tnum" dir="ltr" type="number" min="16" max="8192" value={ai.maxTokens} onChange={(e) => setAi({ ...ai, maxTokens: Number(e.target.value) })} />
                  </Field>
                  <Field label="Timeout (ms)">
                    <input className="field tnum" dir="ltr" type="number" min="3000" max="180000" step="1000" value={ai.requestTimeout} onChange={(e) => setAi({ ...ai, requestTimeout: Number(e.target.value) })} />
                  </Field>
                  <Field label="پیام‌های Context">
                    <input className="field tnum" dir="ltr" type="number" min="1" max="100" value={ai.maxContextMessages} onChange={(e) => setAi({ ...ai, maxContextMessages: Number(e.target.value) })} />
                  </Field>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const res = await api("test-ai");
                      setAiTest(res);
                      setMessage(
                        res.ok
                          ? { tone: "ok", text: `اتصال موفق (${res.latencyMs} میلی‌ثانیه) — مدل: ${res.model ?? ai.model}` }
                          : { tone: "bad", text: res.error || "اتصال ناموفق" },
                      );
                    })
                  }
                >
                  {busy ? <Spinner /> : null} آزمایش اتصال
                </button>
                <button
                  className="btn btn-primary"
                  disabled={busy || !ai.baseUrl || !ai.model}
                  onClick={() =>
                    run(async () => {
                      await api("save-ai", ai);
                      await load();
                      setMessage({ tone: "ok", text: "تنظیمات هوش مصنوعی ذخیره شد." });
                      setStep(4);
                    })
                  }
                >
                  ذخیره و ادامه
                </button>
                {aiTest && !aiTest.ok ? <span className="text-[13px] text-pom">{aiTest.error}</span> : null}
              </div>
              <button className="text-[13px] font-semibold text-stone underline" onClick={() => setStep(4)}>
                رد شدن از این مرحله
              </button>
            </section>
          ) : null}

          {/* ---------------- step 4 ---------------- */}
          {step === 4 ? (
            <section className="rise space-y-5">
              <h1 className="text-2xl">اتصال به پیام‌رسان بله</h1>
              <Notice tone="idle">
                {status?.bale?.bridgeMode?"پاسخ پیام‌های بله از تیم‌منیجر دریافت می‌شود. کلید AI جداگانه فقط برای وب‌چت اختیاری است.":"توکن بازو پیام‌ها را منتقل می‌کند؛ برای تولید پاسخ هوشمند، تنظیمات AI نیز لازم است."}
              </Notice>

              <div className="card space-y-4 p-5">
                <Field
                  label="Bot Token"
                  hint="از @botfather در بله دریافت می‌شود. این توکن فقط برای ارسال و دریافت پیام است و موتور هوش مصنوعی نیست."
                >
                  <input
                    className="field"
                    dir="ltr"
                    type="password"
                    autoComplete="off"
                    placeholder={status?.bale?.tokenMasked || "123456789:…"}
                    value={bale.token}
                    onChange={(e) => setBale({ ...bale, token: e.target.value })}
                  />
                </Field>

                <div>
                  <Label hint="در محیط Production از Webhook و در توسعه از Long Polling استفاده کنید.">
                    روش دریافت پیام‌ها
                  </Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(["webhook", "polling"] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setBale({ ...bale, mode: m })}
                        className={`rounded-xl border p-3 text-right transition-colors ${
                          bale.mode === m
                            ? "border-turq bg-turq/10"
                            : "border-ink/15 hover:border-turq/50 dark:border-cream/15"
                        }`}
                      >
                        <div className="text-[14px] font-bold">{m === "webhook" ? "Webhook (پیشنهادی)" : "Long Polling (توسعه)"}</div>
                        <div className="text-[12px] text-stone">
                          {m === "webhook" ? "ثبت خودکار روی دامنه HTTPS" : "دریافت با getUpdates و قفل Redis"}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {status?.bale?.mode === "webhook" ? (
                  <div className="rounded-xl bg-paper-2 p-3 dark:bg-kiln-3">
                    <div className="micro text-stone">Webhook URL (بدون نمایش Secret)</div>
                    <div className="mt-1 truncate text-[12px] font-medium" dir="ltr">
                      {status.webhook?.url ?? `${pre?.baseUrl.value ?? ""}/api/bale/webhook/…`}
                    </div>
                  </div>
                ) : null}

                <a
                  className="inline-block text-[13px] font-semibold text-turq underline"
                  href="https://ble.ir/botfather"
                  target="_blank"
                  rel="noreferrer"
                >
                  راهنمای ساخت بازو با @botfather ↗
                </a>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api("save-bale", bale);
                      const res = await api("test-bale");
                      setBaleTest(res);
                      await load();
                      setMessage({ tone: "ok", text: `اتصال موفق: ${res.bot?.name ?? ""} @${res.bot?.username ?? ""}` });
                    })
                  }
                >
                  {busy ? <Spinner /> : null} ذخیره و آزمایش توکن (getMe)
                </button>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api("save-bale", bale);
                      await load();
                      setStep(5);
                    })
                  }
                >
                  ذخیره و ادامه
                </button>
              </div>
              {baleTest ? (
                <Notice tone={baleTest.ok ? "ok" : "bad"}>
                  {baleTest.ok
                    ? `بازو پاسخ داد: ${baleTest.bot?.name ?? ""} @${baleTest.bot?.username ?? ""} (${baleTest.latencyMs} میلی‌ثانیه)`
                    : baleTest.error}
                </Notice>
              ) : null}
              <button className="text-[13px] font-semibold text-stone underline" onClick={() => setStep(5)}>
                رد شدن از این مرحله
              </button>
            </section>
          ) : null}

          {/* ---------------- step 5 ---------------- */}
          {step === 5 ? (
            <section className="rise space-y-5">
              <h1 className="text-2xl">بررسی نهایی و فعال‌سازی</h1>
              <p className="text-[14px] text-ink-2 dark:text-cream/70">
                با فشردن «ذخیره و فعال‌سازی»، سیستم به‌ترتیب getMe، setWebhook و getWebhookInfo را اجرا می‌کند و بدون نیاز به Build یا Restart آماده می‌شود.
              </p>

              <div className="card divide-y divide-ink/10 dark:divide-cream/10">
                {readyFlags.map((f, i) => (
                  <div
                    key={f.key}
                    className="flex items-center gap-3 px-4 py-3.5"
                    style={{ animation: `ignite .24s ease-out ${i * 0.12}s both` }}
                  >
                    <span style={{ color: f.ok ? "#14A3A1" : "#C97A0E" }}>
                      <Star size={13} />
                    </span>
                    <div className="flex-1">
                      <div className="text-[14px] font-bold">{f.label}</div>
                      <div className="text-[13px] text-stone">{f.detail}</div>
                    </div>
                    <span className="micro" style={{ color: f.ok ? "#0E7C7B" : "#C97A0E" }}>
                      {f.ok ? "موفق" : "ناموفق"}
                    </span>
                  </div>
                ))}
              </div>

              {!allOk ? (
                <Notice tone="warn">
                  همهٔ موارد الزامی باید موفق باشند تا سیستم READY شود. {readyFlags.filter((f) => !f.ok).map((f) => f.label).join("، ")} هنوز آماده نیست.
                </Notice>
              ) : null}

              {activation ? (
                <div className="space-y-3">
                  <Notice tone={activation.ok ? "ok" : "bad"}>
                    {activation.ok ? "سیستم با موفقیت فعال شد." : activation.error || "فعال‌سازی ناموفق بود."}
                  </Notice>
                  {activation.steps?.map((s) => (
                    <div key={s.key} className="flex items-center gap-2.5 text-[13px]">
                      <span style={{ color: s.ok ? "#0E7C7B" : "#9B2226" }}>
                        <Star size={11} />
                      </span>
                      <span className="font-bold">{s.label}</span>
                      <span className="text-stone">{s.detail}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-3">
                <button className="btn btn-ghost" onClick={() => setStep(4)}>بازگشت</button>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const res = await api("activate");
                      setActivation(res);
                      await load();
                      if (res.ok) {
                        setMessage({ tone: "ok", text: "راه‌اندازی کامل شد." });
                        setTimeout(() => router.push("/login"), 900);
                      }
                    })
                  }
                >
                  {busy ? <Spinner /> : null} ذخیره و فعال‌سازی
                </button>
                {status?.status === "READY" ? (
                  <button className="btn btn-ghost" onClick={() => router.push("/login")}>
                    رفتن به ورود
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}
        </main>

        <footer className="relative mt-8 text-[12px] text-stone">
          محیط: {pre?.environment ?? "—"} · دامنه: {pre?.baseUrl.value ?? "—"}
        </footer>
      </div>

      {/* ---------- material panel ---------- */}
      <div className="relative hidden overflow-hidden bg-kiln lg:block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/tile-panel.jpg"
          alt="کاشی‌کاری هشت‌پر ایرانی"
          className="absolute inset-0 h-full w-full object-cover"
          style={{ objectPosition: "center 30%" }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-kiln via-kiln/40 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-10 text-cream">
          <div className="micro text-turq-light">راه‌اندازی در پنج گام</div>
          <p className="mt-3 max-w-sm text-[15px] leading-relaxed">
            نام، لوگو، رنگ‌ها و متن خوش‌آمد این سیستم بعداً از پنل مدیریت قابل تغییر است؛
            هیچ نیازی به ویرایش کد یا ساخت مجدد نخواهید داشت.
          </p>
        </div>
      </div>
    </div>
  );
}
