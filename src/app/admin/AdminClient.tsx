"use client";

import { useCallback, useEffect, useState } from "react";
import AppShell, { useSystemStatus } from "@/components/AppShell";
import { Field, Notice, Spinner, Star, StatusPill, type Tone } from "@/components/ui";

type Tab = "dash" | "ai" | "bale" | "users" | "settings" | "jobs" | "audit";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "dash", label: "داشبورد" },
  { id: "ai", label: "هوش مصنوعی" },
  { id: "bale", label: "اتصال بله" },
  { id: "users", label: "کاربران" },
  { id: "settings", label: "تنظیمات" },
  { id: "jobs", label: "شغل‌ها" },
  { id: "audit", label: "گزارش تغییرات" },
];

function Toast({ msg }: { msg: { tone: Tone; text: string } | null }) {
  if (!msg) return null;
  return (
    <div className="mb-5">
      <Notice tone={msg.tone}>{msg.text}</Notice>
    </div>
  );
}

export default function AdminClient() {
  const [tab, setTab] = useState<Tab>("dash");
  const [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null);
  const { status, reload } = useSystemStatus(20000);

  const notify = (tone: Tone, text: string) => {
    setMsg({ tone, text });
    setTimeout(() => setMsg(null), 6000);
  };

  return (
    <AppShell title="پنل مدیریت" subtitle="وضعیت، پیکربندی و عملیات سیستم">
      <Toast msg={msg} />

      <div className="mb-6 flex flex-wrap gap-1.5 border-b border-ink/10 pb-3 dark:border-cream/10">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3.5 py-2 text-[13px] font-bold transition-colors ${
              tab === t.id ? "bg-ink text-paper dark:bg-cream dark:text-kiln" : "text-stone hover:bg-ink/5 dark:hover:bg-cream/10"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "dash" ? <Dashboard status={status} reload={reload} onGo={setTab} /> : null}
      {tab === "ai" ? <AiTab notify={notify} /> : null}
      {tab === "bale" ? <BaleTab notify={notify} status={status} reload={reload} /> : null}
      {tab === "users" ? <UsersTab notify={notify} /> : null}
      {tab === "settings" ? <SettingsTab notify={notify} /> : null}
      {tab === "jobs" ? <JobsTab notify={notify} /> : null}
      {tab === "audit" ? <AuditTab /> : null}
    </AppShell>
  );
}

/* ------------------------------------------------------------------ dash */

function Dashboard({
  status,
  reload,
  onGo,
}: {
  status: ReturnType<typeof useSystemStatus>["status"];
  reload: () => void;
  onGo: (t: Tab) => void;
}) {
  const pre = status?.prerequisites;
  const rows = [
    ...(status?.bale?.bridgeMode?[{label:"تیم‌منیجر (بله)",ok:Boolean(status.bale.bridgeReady),detail:status.bale.bridgeReady?"متصل":"قطع",go:"bale" as Tab}]:[]),
    { label: status?.bale?.bridgeMode?"هوش مصنوعی وب‌چت (اختیاری)":"موتور هوش مصنوعی", ok: Boolean(status?.ai?.configured), detail: status?.ai?.configured ? status?.ai.model || "متصل" : "هوش مصنوعی هنوز تنظیم نشده است", go: "ai" as Tab },
    { label: "اتصال بله", ok: Boolean(status?.bale?.configured), detail: status?.bale?.configured ? `@${status?.bale.botUsername || "—"}` : "توکن بازو ثبت نشده", go: "bale" as Tab },
    { label: "وب‌هوک", ok: status?.webhook?.state === "active" || status?.bale?.mode === "polling", detail: status?.bale?.mode === "polling" ? "حالت Long Polling" : status?.webhook?.state === "active" ? "فعال" : "ثبت نشده", go: "bale" as Tab },
    { label: "کارگر پردازش", ok: Boolean(pre?.worker.ok), detail: pre?.worker.ok ? `${pre.worker.mode} · ${pre.worker.ageSeconds} ثانیه پیش` : "در حال اجرا نیست", go: "jobs" as Tab },
    { label: "پایگاه داده", ok: Boolean(pre?.database.ok), detail: pre?.database.label ?? "—", go: "dash" as Tab },
    { label: "Redis", ok: pre?.redis.ok || !pre?.redis.configured, detail: pre?.redis.label ?? "—", go: "dash" as Tab },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <StatusPill tone={status?.status === "READY" ? "ok" : status?.status === "DEGRADED" ? "warn" : "idle"}>
            {status?.status === "READY" ? "READY" : status?.status === "DEGRADED" ? "DEGRADED" : "PENDING"}
          </StatusPill>
          <span className="text-[13px] text-stone">
            {status?.status === "READY"
              ? "هر دو کانال وب و بله فعال هستند."
              : "برای READY شدن، همهٔ موارد زیر باید موفق باشند."}
          </span>
        </div>
        <button className="btn btn-ghost !py-1.5 text-[13px]" onClick={reload}>
          بروزرسانی وضعیت
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <button
            key={r.label}
            onClick={() => onGo(r.go)}
            className="card flex items-start gap-3 p-4 text-right transition-shadow hover:shadow-md"
          >
            <span className="mt-1" style={{ color: r.ok ? "#0E7C7B" : "#C97A0E" }}>
              <Star size={13} />
            </span>
            <span className="flex-1">
              <span className="block text-[14px] font-bold">{r.label}</span>
              <span className="block text-[12.5px] text-stone">{r.detail}</span>
            </span>
            <span className="micro" style={{ color: r.ok ? "#0E7C7B" : "#C97A0E" }}>
              {r.ok ? "موفق" : "ناموفق"}
            </span>
          </button>
        ))}
      </div>

      {status && !status.ai?.configured ? (
        <Notice tone="warn">
          هوش مصنوعی هنوز تنظیم نشده است. بازوی بله فقط پیام‌ها را منتقل می‌کند و به‌تنهایی موتور پاسخ نیست.
        </Notice>
      ) : null}

      <div className="card p-5">
        <div className="micro text-stone">نکتهٔ عملیاتی</div>
        <p className="mt-2 text-[14px] leading-relaxed">
          تغییرات تنظیمات بلافاصله از طریق دیتابیس و اعلان Redis به کارگر می‌رسد؛ برای اعمال آن‌ها نیازی به
          Build مجدد یا Restart دستی نیست. در صورت خرابی موقت سرویس، پیام کاربر از بین نمی‌رود و وضعیت آن
          در بخش «شغل‌ها» مشخص می‌شود.
        </p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- ai */

function AiTab({ notify }: { notify: (t: Tone, s: string) => void }) {
  const [form, setForm] = useState({
    displayName: "سازگار با OpenAI",
    baseUrl: "",
    apiKey: "",
    model: "",
    systemPrompt: "",
    temperature: 0.7,
    maxTokens: 1024,
    requestTimeout: 45000,
    maxContextMessages: 12,
  });
  const [masked, setMasked] = useState<string | null>(null);
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; latencyMs?: number; error?: string; model?: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/settings", { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json();
    setForm((f) => ({ ...f, ...body.ai, apiKey: "" }));
    setMasked(body.ai.apiKeyMasked ?? null);
    setConfigured(Boolean(body.ai.configured));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ai: form }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "ذخیره ناموفق بود.");
      notify("ok", "تنظیمات هوش مصنوعی ذخیره شد.");
      await load();
    } catch (err) {
      notify("bad", err instanceof Error ? err.message : "خطا");
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    setBusy(true);
    try {
      await save();
      const res = await fetch("/api/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "test-ai" }),
      });
      const body = await res.json();
      setTest(body);
      notify(body.ok ? "ok" : "bad", body.ok ? `اتصال موفق در ${body.latencyMs} میلی‌ثانیه` : body.error);
    } catch {
      notify("bad", "آزمایش اتصال ممکن نشد.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card space-y-4 p-5">
        <Field label="نام نمایشی Provider">
          <input className="field" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
        </Field>
        <Field label="Base URL" hint="آدرس سرویس سازگار با OpenAI. فقط مدیر می‌تواند آن را تغییر دهد و از کاربران عادی پذیرفته نمی‌شود.">
          <input className="field" dir="ltr" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
        </Field>
        <Field label="API Key" hint={masked ? `مقدار فعلی: ${masked} — برای تغییر مقدار تازه وارد کنید؛ خالی گذاشتن یعنی حفظ مقدار قبلی.` : "رمزنگاری‌شده ذخیره می‌شود و هرگز به مرورگر برنمی‌گردد."}>
          <input className="field" dir="ltr" type="password" autoComplete="off" placeholder={masked || "sk-…"} value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
        </Field>
        <Field label="Model">
          <input className="field" dir="ltr" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
        </Field>
        <Field label="System Prompt و رفتار دستیار">
          <textarea className="field min-h-32" value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Temperature">
            <input className="field tnum" dir="ltr" type="number" step="0.1" min="0" max="2" value={form.temperature} onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })} />
          </Field>
          <Field label="Max Tokens">
            <input className="field tnum" dir="ltr" type="number" min="16" max="8192" value={form.maxTokens} onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) })} />
          </Field>
          <Field label="Timeout (ms)">
            <input className="field tnum" dir="ltr" type="number" min="3000" max="180000" step="1000" value={form.requestTimeout} onChange={(e) => setForm({ ...form, requestTimeout: Number(e.target.value) })} />
          </Field>
          <Field label="حداکثر پیام Context">
            <input className="field tnum" dir="ltr" type="number" min="1" max="100" value={form.maxContextMessages} onChange={(e) => setForm({ ...form, maxContextMessages: Number(e.target.value) })} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? <Spinner /> : null} ذخیره
          </button>
          <button className="btn btn-ghost" disabled={busy} onClick={testConnection}>
            آزمایش اتصال
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <div className="card p-5">
          <div className="micro text-stone">وضعیت اتصال</div>
          <div className="mt-2">
            <StatusPill tone={configured ? "ok" : "bad"}>{configured ? "پیکربندی شده" : "پیکربندی نشده"}</StatusPill>
          </div>
          {test ? (
            <p className={`mt-3 text-[13px] ${test.ok ? "text-turq" : "text-pom"}`}>
              {test.ok ? `موفق · ${test.latencyMs} میلی‌ثانیه · ${test.model ?? ""}` : test.error}
            </p>
          ) : (
            <p className="mt-3 text-[13px] text-stone">هنوز آزمایشی انجام نشده است.</p>
          )}
        </div>
        <Notice tone="idle">
          تأخیر، خطاهای 401/403، 429، 5xx، Timeout و پاسخ نامعتبر از هم تفکیک می‌شوند؛ تلاش مجدد با Backoff و Jitter و یک محافظ مدار ساده انجام می‌گیرد.
        </Notice>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ bale */

function BaleTab({
  notify,
  status,
  reload,
}: {
  notify: (t: Tone, s: string) => void;
  status: ReturnType<typeof useSystemStatus>["status"];
  reload: () => void;
}) {
  const [token, setToken] = useState("");
  const [mode, setMode] = useState<"webhook" | "polling">(status?.bale?.mode === "polling" ? "polling" : "webhook");
  const [busy, setBusy] = useState(false);
  const [bridgeData,setBridgeData]=useState<{source:string|null;identities:{chat_id:string;display_name:string|null;last_update:string|null}[]}|null>(null);
  const loadBridgeData=async()=>{try{const r=await fetch("/api/admin/bale/bridge-identities",{cache:"no-store"});const d=await r.json();if(!r.ok||!d.ok)throw Error("دریافت شناسه‌ها ناموفق بود");setBridgeData(d);}catch(e){notify("bad",e instanceof Error?e.message:"خطا");}};

  const [info, setInfo] = useState<{
    bot?: { name?: string | null; username?: string | null };
    webhook?: { url: string | null; active: boolean; live?: string | null };
    error?: string;
  } | null>(null);

  const call = async (action: string, data?: unknown) => {
    const res = await fetch("/api/admin/bale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, data }),
    });
    return res.json();
  };

  const saveAndTest = async () => {
    setBusy(true);
    try {
      if (token) {
        const r = await fetch("/api/setup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "save-bale", data: { token, mode } }),
        });
        if (!r.ok) throw new Error("ذخیره توکن ناموفق بود.");
      }
      const res = await call("test-token");
      setInfo(res);
      notify(res.ok ? "ok" : "bad", res.ok ? `اتصال موفق: ${res.bot?.name} @${res.bot?.username}` : res.error);
      reload();
    } catch (err) {
      notify("bad", err instanceof Error ? err.message : "خطا");
    } finally {
      setBusy(false);
    }
  };

  const webhookAction = async (action: string, label: string) => {
    setBusy(true);
    try {
      const res = await call(action);
      notify(res.ok ? "ok" : "bad", res.ok ? `${label} انجام شد.` : res.error);
      reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        <div className="card space-y-4 p-5">
          <Field label="Bot Token" hint="توکن بازو فقط برای ارسال و دریافت پیام است؛ موتور هوش مصنوعی جداگانه تنظیم می‌شود.">
            <input className="field" dir="ltr" type="password" autoComplete="off" placeholder={status?.bale?.configured ? "••••••••" : "123456789:…"} value={token} onChange={(e) => setToken(e.target.value)} />
          </Field>

          <div>
            <div className="mb-1.5 text-[13px] font-semibold">روش دریافت پیام</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["webhook", "polling"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`rounded-xl border p-3 text-right ${mode === m ? "border-turq bg-turq/10" : "border-ink/15 dark:border-cream/15"}`}
                >
                  <div className="text-[14px] font-bold">{m === "webhook" ? "Webhook" : "Long Polling"}</div>
                  <div className="text-[12px] text-stone">{m === "webhook" ? "برای محیط Production" : "برای توسعه و نصب تک‌نسخه‌ای"}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy} onClick={saveAndTest}>
              {busy ? <Spinner /> : null} ذخیره و آزمایش (getMe)
            </button>
            <button className="btn btn-ghost" disabled={busy || mode !== "webhook"} onClick={() => webhookAction("register-webhook", "ثبت مجدد وب‌هوک")}>
              ثبت مجدد Webhook
            </button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => webhookAction("delete-webhook", "حذف وب‌هوک")}>
              حذف Webhook
            </button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => webhookAction("webhook-info", "بررسی وضعیت")}>
              بررسی وضعیت
            </button>
          </div>
        </div>

        <div className="card space-y-3 p-5">
          <div className="font-semibold">اتصال به تیم‌منیجر</div>
          <p className="text-[12.5px] text-stone">برای نگاشت خصوصی هر کاربر، شناسه بازو و گفتگو را در مدیریت دسترسی اعضای تیم‌منیجر ثبت کنید.</p>
          <button className="btn btn-ghost" onClick={loadBridgeData}>نمایش شناسه‌های اتصال</button>
          {bridgeData&&<><div dir="ltr" className="break-all">{bridgeData.source||"—"}</div><ul>{bridgeData.identities.map(x=><li key={x.chat_id}>{x.display_name||"کاربر"}: <span dir="ltr">{x.chat_id}</span>{x.last_update&&<> · آخرین update: <span dir="ltr">{x.last_update}</span></>}</li>)}</ul></>}
        </div>
        <div className="card p-5">
          <div className="micro text-stone">Webhook URL</div>
          <div className="mt-1 break-all text-[12.5px]" dir="ltr">
            {status?.webhook?.url ?? "— ثبت نشده —"}
          </div>
          <p className="mt-2 text-[12.5px] text-stone">
            Secret مسیر به‌صورت Hash ذخیره می‌شود و هرگز در پاسخ API، لاگ یا مرورگر دیده نمی‌شود؛ درخواست با
            Secret نامعتبر پاسخ 404 می‌گیرد.
          </p>
        </div>
      </div>

      <div className="space-y-4">
        <div className="card p-5">
          <div className="micro text-stone">هویت بازو</div>
          <div className="mt-2 text-[15px] font-bold">
            {info?.bot?.name ?? status?.bale?.botName ?? "—"}
          </div>
          <div className="text-[13px] text-turq" dir="ltr">
            @{info?.bot?.username ?? status?.bale?.botUsername ?? "—"}
          </div>
          {info?.error ? <p className="mt-2 text-[13px] text-pom">{info.error}</p> : null}
        </div>

        <div className="card p-5">
          <div className="micro text-stone">نرخ ارسال (قابل تنظیم)</div>
          <p className="mt-2 text-[13px] leading-relaxed text-stone">
            محدودیت‌های نرخ ارسال در تنظیمات پایگاه داده نگهداری می‌شوند و هیچ مقدار ثابت و تأییدنشده‌ای در کد
            Hard-code نشده است.
          </p>
        </div>

        <Notice tone="idle">
          پاسخ‌های بلندتر از ۴۰۹۶ کاراکتر هوشمندانه از مرز پاراگراف یا جمله تقسیم می‌شوند و هیچ بخشی حذف نمی‌شود.
        </Notice>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- users */

function UsersTab({ notify }: { notify: (t: Tone, s: string) => void }) {
  const [rows, setRows] = useState<Array<{ id: string; name: string; email: string; role: string; disabled: boolean }>>([]);
  const [selfId, setSelfId] = useState<string>("");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/users", { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json();
    setRows(body.users ?? []);
    setSelfId(body.selfId ?? "");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "ساخت کاربر ناموفق بود.");
      notify("ok", "کاربر ساخته شد.");
      setForm({ name: "", email: "", password: "" });
      await load();
    } catch (err) {
      notify("bad", err instanceof Error ? err.message : "خطا");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (u: { id: string; disabled: boolean }) => {
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: u.id, disabled: !u.disabled }),
    });
    const body = await res.json();
    if (!res.ok) return notify("bad", body?.error || "تغییر وضعیت ناموفق بود.");
    notify("ok", u.disabled ? "کاربر فعال شد." : "کاربر غیرفعال شد.");
    await load();
  };

  const remove = async (u: { id: string; name: string }) => {
    if (!confirm(`حساب «${u.name}» و گفتگوهایش حذف شود؟`)) return;
    const res = await fetch(`/api/admin/users?id=${u.id}`, { method: "DELETE" });
    const body = await res.json();
    if (!res.ok) return notify("bad", body?.error || "حذف ناموفق بود.");
    notify("ok", "کاربر حذف شد.");
    await load();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card overflow-hidden">
        <table className="w-full text-right text-[13.5px]">
          <thead className="bg-paper-2 dark:bg-kiln-3">
            <tr>
              <th className="px-4 py-3 font-bold">نام</th>
              <th className="px-4 py-3 font-bold">ایمیل</th>
              <th className="px-4 py-3 font-bold">نقش</th>
              <th className="px-4 py-3 font-bold">وضعیت</th>
              <th className="px-4 py-3 font-bold">عملیات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10 dark:divide-cream/10">
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-3 font-semibold">{u.name}</td>
                <td className="px-4 py-3" dir="ltr">{u.email}</td>
                <td className="px-4 py-3">{u.role === "ADMIN" ? "مدیر" : "کاربر"}</td>
                <td className="px-4 py-3">
                  <StatusPill tone={u.disabled ? "bad" : "ok"}>{u.disabled ? "غیرفعال" : "فعال"}</StatusPill>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-1.5">
                    <button className="btn btn-ghost !py-1 text-[12px]" onClick={() => toggle(u)}>
                      {u.disabled ? "فعال‌سازی" : "غیرفعال‌سازی"}
                    </button>
                    <button
                      className="btn btn-danger !py-1 text-[12px]"
                      disabled={u.id === selfId}
                      onClick={() => remove(u)}
                    >
                      حذف
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-stone">کاربری ثبت نشده است.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="card space-y-3 p-5">
        <div className="micro text-stone">ساخت کاربر جدید</div>
        <input className="field" placeholder="نام" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className="field" dir="ltr" type="email" placeholder="ایمیل" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <input className="field" dir="ltr" type="password" placeholder="رمز (حداقل ۱۰ کاراکتر)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <button className="btn btn-primary w-full" disabled={busy || form.name.length < 2 || !form.email.includes("@") || form.password.length < 10} onClick={create}>
          {busy ? <Spinner /> : null} ساخت کاربر
        </button>
        <p className="text-[12px] leading-relaxed text-stone">
          کاربران عادی فقط به گفتگوها و پیام‌های خودشان دسترسی دارند.
        </p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- settings */

function SettingsTab({ notify }: { notify: (t: Tone, s: string) => void }) {
  const [form, setForm] = useState({
    appName: "دستیار من",
    brandMark: "د",
    welcomeText: "",
    accentColor: "#0E7C7B",
    theme: "light" as "light" | "dark",
    publicSignup: false,
    loginRateLimit: 8,
    chatRateLimit: 20,
    contextMessages: 12,
    debugLogContent: false,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/admin/settings", { cache: "no-store" });
      if (res.ok) {
        const body = await res.json();
        setForm((f) => ({ ...f, ...body.app }));
      }
    })();
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ app: form }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "ذخیره ناموفق بود.");
      notify("ok", "تنظیمات ذخیره شد؛ بلافاصله اعمال می‌شود.");
    } catch (err) {
      notify("bad", err instanceof Error ? err.message : "خطا");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card space-y-4 p-5">
        <Field label="نام محصول">
          <input className="field" value={form.appName} onChange={(e) => setForm({ ...form, appName: e.target.value })} />
        </Field>
        <Field label="نشان (لوگو)" hint="یک حرف یا نماد کوتاه که در هدر نمایش داده می‌شود.">
          <input className="field" maxLength={3} value={form.brandMark} onChange={(e) => setForm({ ...form, brandMark: e.target.value })} />
        </Field>
        <Field label="متن خوش‌آمد">
          <textarea className="field min-h-24" value={form.welcomeText} onChange={(e) => setForm({ ...form, welcomeText: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="رنگ اصلی" hint="رنگ برند سیستم، به‌صورت HEX.">
            <div className="flex gap-2">
              <input type="color" className="h-10 w-14 cursor-pointer rounded border border-ink/15 bg-transparent" value={form.accentColor} onChange={(e) => setForm({ ...form, accentColor: e.target.value })} />
              <input className="field flex-1" dir="ltr" value={form.accentColor} onChange={(e) => setForm({ ...form, accentColor: e.target.value })} />
            </div>
          </Field>
          <Field label="پوستهٔ پیش‌فرض">
            <select className="field" value={form.theme} onChange={(e) => setForm({ ...form, theme: e.target.value as "light" | "dark" })}>
              <option value="light">روشن</option>
              <option value="dark">تاریک</option>
            </select>
          </Field>
          <Field label="سقف ورود در دقیقه" hint="برای جلوگیری از حملهٔ Brute Force.">
            <input className="field tnum" dir="ltr" type="number" min="3" max="100" value={form.loginRateLimit} onChange={(e) => setForm({ ...form, loginRateLimit: Number(e.target.value) })} />
          </Field>
          <Field label="سقف پیام کاربر در دقیقه">
            <input className="field tnum" dir="ltr" type="number" min="1" max="500" value={form.chatRateLimit} onChange={(e) => setForm({ ...form, chatRateLimit: Number(e.target.value) })} />
          </Field>
          <Field label="تعداد پیام‌های Context">
            <input className="field tnum" dir="ltr" type="number" min="1" max="100" value={form.contextMessages} onChange={(e) => setForm({ ...form, contextMessages: Number(e.target.value) })} />
          </Field>
        </div>

        <label className="flex items-center gap-2.5 text-[13.5px] font-semibold">
          <input type="checkbox" className="h-4 w-4 accent-[#0E7C7B]" checked={form.publicSignup} onChange={(e) => setForm({ ...form, publicSignup: e.target.checked })} />
          ثبت‌نام عمومی فعال باشد (پیش‌فرض: فقط مدیر کاربر می‌سازد)
        </label>
        <label className="flex items-center gap-2.5 text-[13.5px] font-semibold">
          <input type="checkbox" className="h-4 w-4 accent-[#0E7C7B]" checked={form.debugLogContent} onChange={(e) => setForm({ ...form, debugLogContent: e.target.checked })} />
          ثبت متن پیام‌ها در لاگ (فقط در محیط توسعه و با انتظار صریح)
        </label>

        <button className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? <Spinner /> : null} ذخیره تنظیمات
        </button>
      </div>

      <div className="space-y-4">
        <Notice tone="idle">
          نام، لوگو، رنگ و متن خوش‌آمد این سیستم از همین‌جا تغییر می‌کند و بدون Build یا Restart اعمال می‌شود.
        </Notice>
        <div className="card p-5">
          <div className="micro text-stone">امنیت</div>
          <p className="mt-2 text-[13px] leading-relaxed text-stone">
            همهٔ Secretها با AES-256-GCM و کلیدی فقط از APP_ENCRYPTION_KEY رمزنگاری می‌شوند. بدون این کلید،
            Secretهای پشتیبان قابل بازیابی نیستند.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ jobs */

function JobsTab({ notify }: { notify: (t: Tone, s: string) => void }) {
  const [data, setData] = useState<{
    jobs: Array<{ id: string; type: string; status: string; attempts: number; maxAttempts: number; lastError: string | null; createdAt: string }>;
    outbox: Array<{ id: string; status: string; attempts: number; lastError: string | null; createdAt: string }>;
    stats: Record<string, number>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/jobs", { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 8000);
    return () => clearInterval(id);
  }, [load]);

  const retry = async (id: string) => {
    setBusy(true);
    const res = await fetch("/api/admin/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "retry", id }),
    });
    const body = await res.json();
    setBusy(false);
    notify(body.ok ? "ok" : "bad", body.ok ? "در صف قرار گرفت." : "تلاش مجدد ممکن نشد.");
    await load();
  };

  const retryAll = async () => {
    setBusy(true);
    const res = await fetch("/api/admin/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "retry-all" }),
    });
    const body = await res.json();
    setBusy(false);
    notify("ok", `${body.count ?? 0} شغل دوباره در صف قرار گرفت.`);
    await load();
  };

  if (!data) return <div className="flex items-center gap-2 text-stone"><Spinner /> در حال بارگذاری…</div>;

  const failed = data.jobs.filter((j) => j.status === "DEAD" || j.status === "FAILED");

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {Object.entries(data.stats).map(([k, v]) => (
          <div key={k} className="card p-4">
            <div className="micro text-stone">{k}</div>
            <div className="mt-1 text-2xl font-extrabold tnum">{v}</div>
          </div>
        ))}
      </div>

      {failed.length ? (
        <div className="flex items-center justify-between gap-3">
          <Notice tone="bad">{failed.length} شغل ناموفق داریم که باید بررسی شود.</Notice>
          <button className="btn btn-ghost shrink-0" disabled={busy} onClick={retryAll}>
            تلاش مجدد همه
          </button>
        </div>
      ) : (
        <Notice tone="ok">همهٔ شغل‌ها سالم هستند.</Notice>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-right text-[13px]">
          <thead className="bg-paper-2 dark:bg-kiln-3">
            <tr>
              <th className="px-4 py-3 font-bold">نوع</th>
              <th className="px-4 py-3 font-bold">وضعیت</th>
              <th className="px-4 py-3 font-bold">تلاش</th>
              <th className="px-4 py-3 font-bold">خطا</th>
              <th className="px-4 py-3 font-bold">تاریخ</th>
              <th className="px-4 py-3 font-bold">عملیات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10 dark:divide-cream/10">
            {data.jobs.slice(0, 40).map((j) => (
              <tr key={j.id}>
                <td className="px-4 py-2.5 font-mono text-[12px]" dir="ltr">{j.type}</td>
                <td className="px-4 py-2.5">
                  <StatusPill tone={j.status === "COMPLETED" ? "ok" : j.status === "DEAD" || j.status === "FAILED" ? "bad" : "idle"}>
                    {j.status}
                  </StatusPill>
                </td>
                <td className="px-4 py-2.5 tnum">{j.attempts}/{j.maxAttempts}</td>
                <td className="max-w-[280px] truncate px-4 py-2.5 text-stone">{j.lastError ?? "—"}</td>
                <td className="px-4 py-2.5 tnum text-stone">{new Date(j.createdAt).toLocaleString("fa-IR")}</td>
                <td className="px-4 py-2.5">
                  {(j.status === "DEAD" || j.status === "FAILED") && (
                    <button className="btn btn-ghost !py-1 text-[12px]" disabled={busy} onClick={() => retry(j.id)}>
                      تلاش مجدد
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {data.jobs.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-stone">شغلی ثبت نشده است.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <div className="border-b border-ink/10 px-4 py-3 text-[14px] font-bold dark:border-cream/10">صف پیام‌های خروجی بله</div>
        <table className="w-full text-right text-[13px]">
          <thead className="bg-paper-2 dark:bg-kiln-3">
            <tr>
              <th className="px-4 py-3 font-bold">وضعیت</th>
              <th className="px-4 py-3 font-bold">تلاش</th>
              <th className="px-4 py-3 font-bold">خطا</th>
              <th className="px-4 py-3 font-bold">تاریخ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10 dark:divide-cream/10">
            {data.outbox.slice(0, 30).map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-2.5">
                  <StatusPill tone={o.status === "SENT" ? "ok" : o.status === "FAILED" ? "bad" : "idle"}>{o.status}</StatusPill>
                </td>
                <td className="px-4 py-2.5 tnum">{o.attempts}</td>
                <td className="max-w-[320px] truncate px-4 py-2.5 text-stone">{o.lastError ?? "—"}</td>
                <td className="px-4 py-2.5 tnum text-stone">{new Date(o.createdAt).toLocaleString("fa-IR")}</td>
              </tr>
            ))}
            {data.outbox.length === 0 ? (
              <tr><td colSpan={4} className="px-4 py-6 text-center text-stone">پیام خروجی در صف نیست.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- audit */

function AuditTab() {
  const [entries, setEntries] = useState<Array<{ id: number; actorEmail: string | null; action: string; targetType: string | null; targetId: string | null; metadata: unknown; createdAt: string }>>([]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/admin/audit", { cache: "no-store" });
      if (res.ok) setEntries((await res.json()).entries ?? []);
    })();
  }, []);

  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-right text-[13px]">
        <thead className="bg-paper-2 dark:bg-kiln-3">
          <tr>
            <th className="px-4 py-3 font-bold">زمان</th>
            <th className="px-4 py-3 font-bold">کاربر</th>
            <th className="px-4 py-3 font-bold">عملیات</th>
            <th className="px-4 py-3 font-bold">هدف</th>
            <th className="px-4 py-3 font-bold">جزئیات</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10 dark:divide-cream/10">
          {entries.map((e) => (
            <tr key={e.id}>
              <td className="px-4 py-2.5 tnum text-stone">{new Date(e.createdAt).toLocaleString("fa-IR")}</td>
              <td className="px-4 py-2.5" dir="ltr">{e.actorEmail ?? "—"}</td>
              <td className="px-4 py-2.5 font-mono text-[12px]" dir="ltr">{e.action}</td>
              <td className="px-4 py-2.5">{e.targetType ?? "—"} {e.targetId ? <span className="text-stone">({e.targetId.slice(0, 8)})</span> : null}</td>
              <td className="px-4 py-2.5 text-stone">{JSON.stringify(e.metadata)}</td>
            </tr>
          ))}
          {entries.length === 0 ? (
            <tr><td colSpan={5} className="px-4 py-6 text-center text-stone">هنوز رویدادی ثبت نشده است.</td></tr>
          ) : null}
        </tbody>
      </table>
      <p className="px-4 py-3 text-[12px] text-stone">
        مقادیر Secretها هرگز در این گزارش ثبت نمی‌شوند.
      </p>
    </div>
  );
}
