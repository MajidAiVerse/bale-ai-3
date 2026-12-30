"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Star, Spinner, type Tone } from "@/components/ui";

export interface SystemStatus {
  status: "PENDING" | "READY" | "DEGRADED";
  adminExists: boolean;
  prerequisites?: {
    database: { ok: boolean; label: string };
    redis: { ok: boolean; configured: boolean; label: string };
    worker: { ok: boolean; ageSeconds: number | null; mode: string };
    baseUrl: { value: string; configured: boolean };
    https: { ok: boolean; value: string; production: boolean };
  };
  ai?: { configured: boolean; model?: string | null };
  bale?: {
    configured: boolean;
    bridgeMode?:boolean; bridgeReady?:boolean;
    botUsername?: string | null;
    botName?: string | null;
    mode?: string;
  };
  webhook?: { state: string; url: string | null };
}

const STATUS_TEXT: Record<string, { label: string; tone: Tone }> = {
  READY: { label: "آماده", tone: "ok" },
  DEGRADED: { label: "نیمه‌فعال", tone: "warn" },
  PENDING: { label: "در حال راه‌اندازی", tone: "idle" },
};

function lampTone(ok: boolean): Tone {
  return ok ? "ok" : "bad";
}

export function useSystemStatus(refreshMs = 15000) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/setup", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setStatus((await res.json()) as SystemStatus);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), refreshMs);
    return () => clearInterval(id);
  }, [load, refreshMs]);

  return { status, loading, reload: load };
}

function Lamp({
  label,
  ok,
  detail,
}: {
  label: string;
  ok: boolean;
  detail?: string;
}) {
  const color = ok ? "#14A3A1" : "#C97A0E";
  return (
    <div className="flex items-center gap-2.5 py-1.5">
      <span className="ignite" style={{ color }}>
        <Star size={13} />
      </span>
      <span className="flex-1 text-[13px] font-medium text-cream/90">{label}</span>
      <span className="micro tnum" style={{ color }}>
        {detail ?? (ok ? "فعال" : "خطا")}
      </span>
    </div>
  );
}

const NAV = [
  { href: "/chat", label: "گفتگو" },
  { href: "/admin", label: "مدیریت" },
  { href: "/health", label: "سلامت" },
];

export default function AppShell({
  children,
  title,
  subtitle,
}: {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
}) {
  const { status, loading, reload } = useSystemStatus();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("da-theme", next ? "dark" : "light");
    } catch {
      /* ignore */
    }
  };

  const logout = async () => {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    }).catch(() => undefined);
    router.push("/login");
    router.refresh();
  };

  const st = status ? STATUS_TEXT[status.status] ?? STATUS_TEXT.PENDING : STATUS_TEXT.PENDING;
  const pre = status?.prerequisites;

  const consolePanel = (
    <div className="flex h-full flex-col gap-5 bg-kiln px-5 py-6 text-cream">
      <div className="flex items-center justify-between">
        <div>
          <div className="micro text-cream/50">کنسول وضعیت</div>
          <div className="mt-1 flex items-center gap-2">
            <span style={{ color: st.tone === "ok" ? "#14A3A1" : st.tone === "warn" ? "#C97A0E" : "#8C8478" }}>
              <Star size={14} />
            </span>
            <span className="text-[15px] font-bold">{st.label}</span>
          </div>
        </div>
        <button
          onClick={reload}
          className="rounded-lg border border-cream/20 px-2 py-1 text-[11px] hover:bg-cream/10"
          aria-label="به‌روزرسانی وضعیت"
        >
          بروزرسانی
        </button>
      </div>

      <div className="h-px bg-cream/15" />

      <div className="divide-y divide-cream/10">
        {loading ? (
          <div className="flex items-center gap-2 py-4 text-cream/60">
            <Spinner /> <span className="text-[13px]">در حال خواندن وضعیت…</span>
          </div>
        ) : status ? (
          <>
            <Lamp label="هوش مصنوعی" ok={Boolean(status.ai?.configured)} detail={status.ai?.configured ? "متصل" : "تنظیم نشده"} />
            {status.bale?.bridgeMode&&<Lamp label="تیم‌منیجر (بله)" ok={Boolean(status.bale.bridgeReady)} detail={status.bale.bridgeReady?"متصل":"قطع"} />}
            <Lamp label="بازوی بله" ok={Boolean(status.bale?.configured)} detail={status.bale?.configured ? "متصل" : "تنظیم نشده"} />
            <Lamp
              label="وب‌هوک"
              ok={status.webhook?.state === "active"}
              detail={
                status.bale?.mode === "polling"
                  ? "پولینگ"
                  : status.webhook?.state === "active"
                    ? "فعال"
                    : status.webhook?.state === "not_applicable"
                      ? "—"
                      : "ثبت نشده"
              }
            />
            <Lamp label="کارگر پردازش" ok={Boolean(pre?.worker.ok)} detail={pre?.worker.ok ? pre?.worker.mode : "توقف"} />
            <Lamp label="پایگاه داده" ok={Boolean(pre?.database.ok)} detail={pre?.database.ok ? "متصل" : "قطع"} />
            <Lamp
              label="Redis"
              ok={pre?.redis.ok || !pre?.redis.configured}
              detail={!pre?.redis.configured ? "اختیاری" : pre?.redis.ok ? "متصل" : "قطع"}
            />
          </>
        ) : (
          <div className="py-4 text-[13px] text-pom">وضعیت در دسترس نیست.</div>
        )}
      </div>

      <div className="h-px bg-cream/15" />

      <nav className="flex flex-col gap-1">
        {NAV.map((item) => {
          const active = pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className={`rounded-lg px-3 py-2 text-[14px] font-semibold transition-colors ${
                active ? "bg-turq text-white" : "text-cream/80 hover:bg-cream/10"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto flex flex-col gap-2">
        <button onClick={toggleTheme} className="btn btn-ghost !text-cream text-[13px]">
          {dark ? "حالت روشن" : "حالت تاریک"}
        </button>
        <button onClick={logout} className="btn btn-ghost !text-cream text-[13px]">
          خروج
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh">
      {/* right-hand status console (leading edge in RTL) */}
      <aside className="fixed inset-y-0 right-0 z-40 hidden w-[264px] lg:block">{consolePanel}</aside>

      {/* mobile header */}
      <header className="sticky top-0 z-40 flex items-center justify-between border-b border-ink/10 bg-paper/95 px-4 py-3 backdrop-blur dark:border-cream/10 dark:bg-kiln/95 lg:hidden">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-turq font-bold text-white">د</span>
          <span className="text-[15px] font-bold">دستیار من</span>
        </div>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          className="btn btn-ghost !py-1.5 text-[13px]"
          aria-expanded={menuOpen}
        >
          {menuOpen ? "بستن" : "منو و وضعیت"}
        </button>
      </header>

      {menuOpen ? (
        <div className="fixed inset-x-0 top-[57px] z-30 max-h-[80dvh] overflow-y-auto border-b border-ink/10 shadow-xl lg:hidden">
          {consolePanel}
        </div>
      ) : null}

      <main className="lg:mr-[264px]">
        {title ? (
          <div className="border-b border-ink/10 px-5 py-5 dark:border-cream/10 sm:px-8">
            <h1 className="text-xl sm:text-2xl">{title}</h1>
            {subtitle ? (
              <p className="mt-1 text-[13px] text-stone">{subtitle}</p>
            ) : null}
          </div>
        ) : null}
        <div className="px-5 py-6 sm:px-8">{children}</div>
      </main>
    </div>
  );
}
