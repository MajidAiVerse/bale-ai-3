"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { Notice, Spinner, StatusPill } from "@/components/ui";

interface Health {
  status: string;
  uptimeSeconds: number;
  timestamp: string;
  checks: Record<string, { ok: boolean; detail?: string }>;
}

const LABELS: Record<string, string> = {
  database: "پایگاه داده",
  redis: "Redis",
  worker: "کارگر پردازش",
  ai: "موتور هوش مصنوعی",
  bale: "اتصال بله",
  setup: "وضعیت راه‌اندازی",
  settings: "تنظیمات",
};

export default function HealthPage() {
  const [health, setHealth] = useState<Health | null>(null);
  const [ready, setReady] = useState<{ ready: boolean; reasons: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const [h, r] = await Promise.all([
        fetch("/api/health", { cache: "no-store" }).then((x) => x.json()),
        fetch("/api/ready", { cache: "no-store" }).then((x) => x.json()),
      ]);
      setHealth(h);
      setReady(r);
    } catch {
      setError("خواندن وضعیت سلامت ممکن نشد.");
    }
  };

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10000);
    return () => clearInterval(id);
  }, []);

  return (
    <AppShell title="سلامت سیستم" subtitle="به‌روزرسانی خودکار هر ۱۰ ثانیه">
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {!health && !error ? (
        <div className="flex items-center gap-2 text-stone">
          <Spinner /> <span className="text-[14px]">در حال بررسی…</span>
        </div>
      ) : null}

      {health ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <div className="card flex items-center justify-between p-5">
            <div>
              <div className="micro text-stone">وضعیت کلی</div>
              <div className="mt-1 text-xl font-extrabold">
                {health.status === "healthy" ? "سالم" : health.status === "degraded" ? "نیمه‌فعال" : "ناسالم"}
              </div>
            </div>
            <StatusPill tone={health.status === "healthy" ? "ok" : health.status === "degraded" ? "warn" : "bad"}>
              {health.status}
            </StatusPill>
          </div>

          <div className="card p-5">
            <div className="micro text-stone">زمان فعالیت</div>
            <div className="mt-1 text-xl font-extrabold tnum">
              {Math.floor(health.uptimeSeconds / 60)} دقیقه
            </div>
          </div>

          <div className="card p-5">
            <div className="micro text-stone">Readiness</div>
            <div className="mt-1 text-xl font-extrabold">{ready?.ready ? "آماده" : "آماده نیست"}</div>
            {ready && !ready.ready ? (
              <div className="mt-1 text-[12px] text-pom">{ready.reasons.join("، ")}</div>
            ) : null}
          </div>

          {Object.entries(health.checks).map(([key, value]) => (
            <div key={key} className="card flex items-center gap-3 p-5">
              <StatusPill tone={value.ok ? "ok" : "bad"}>{value.ok ? "فعال" : "خطا"}</StatusPill>
              <div>
                <div className="text-[14px] font-bold">{LABELS[key] ?? key}</div>
                {value.detail ? <div className="text-[12px] text-stone">{value.detail}</div> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <p className="mt-6 text-[12px] text-stone tnum">
        آخرین بررسی: {health ? new Date(health.timestamp).toLocaleString("fa-IR") : "—"}
      </p>
    </AppShell>
  );
}
