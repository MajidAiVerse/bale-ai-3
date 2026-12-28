"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Notice, Spinner } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();

  const firstAdminExists = async () => {
    try {
      const res = await fetch("/api/setup", { cache: "no-store" });
      const body = await res.json();
      return Boolean(body.adminExists);
    } catch {
      return true;
    }
  };

  const [mode, setMode] = useState<"login" | "register">("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [publicSignup, setPublicSignup] = useState(false);
  const [appName, setAppName] = useState("دستیار من");

  useEffect(() => {
    void (async () => {
      try {
        const me = await fetch("/api/auth", { cache: "no-store" }).then((r) => r.json());
        if (me.user) {
          router.replace(me.user.role === "ADMIN" ? "/admin" : "/chat");
          return;
        }
        setPublicSignup(Boolean(me.publicSignup));
        if (me.appName) setAppName(me.appName);
        if (!me.publicSignup && !(await firstAdminExists())) setMode("register");
      } catch {
        /* stay on the form */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "login"
            ? { action: "login", email: form.email, password: form.password }
            : { action: "register", ...form },
        ),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "ورود ناموفق بود.");
      router.replace(body.user?.role === "ADMIN" ? "/admin" : "/chat");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطای ناشناخته");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative grid min-h-dvh place-items-center px-5 py-10">
      <div className="pointer-events-none absolute inset-0 shamseh" aria-hidden />

      <div className="relative w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-turq text-xl font-bold text-white">د</span>
          <div>
            <div className="text-lg font-extrabold leading-tight">{appName}</div>
            <div className="micro text-stone">ورود امن</div>
          </div>
        </div>

        <div className="card p-6">
          <div className="mb-5 flex gap-1 rounded-xl bg-paper-2 p-1 dark:bg-kiln-3">
            <button
              className={`flex-1 rounded-lg px-3 py-2 text-[13px] font-bold ${mode === "login" ? "bg-white shadow-sm dark:bg-kiln" : "text-stone"}`}
              onClick={() => setMode("login")}
            >
              ورود
            </button>
            <button
              className={`flex-1 rounded-lg px-3 py-2 text-[13px] font-bold ${mode === "register" ? "bg-white shadow-sm dark:bg-kiln" : "text-stone"}`}
              onClick={() => setMode("register")}
            >
              ساخت حساب
            </button>
          </div>

          {error ? (
            <div className="mb-4">
              <Notice tone="bad">{error}</Notice>
            </div>
          ) : null}

          <form onSubmit={submit} className="space-y-4">
            {mode === "register" ? (
              <label className="block">
                <span className="text-[13px] font-semibold">نام</span>
                <input
                  className="field mt-1.5"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  minLength={2}
                />
              </label>
            ) : null}
            <label className="block">
              <span className="text-[13px] font-semibold">ایمیل</span>
              <input
                className="field mt-1.5"
                dir="ltr"
                type="email"
                autoComplete="username"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
              />
            </label>
            <label className="block">
              <span className="text-[13px] font-semibold">رمز عبور</span>
              <input
                className="field mt-1.5"
                dir="ltr"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                required
                minLength={mode === "register" ? 10 : 1}
              />
            </label>

            <button
              className="btn btn-primary w-full"
              disabled={
                busy ||
                !form.email ||
                !form.password ||
                (mode === "register" && (form.name.length < 2 || form.password.length < 10))
              }
            >
              {busy ? <Spinner /> : null}
              {mode === "login" ? "ورود" : "ساخت حساب و ورود"}
            </button>
          </form>

          {!publicSignup && mode === "register" ? (
            <p className="mt-4 text-[12px] leading-relaxed text-stone">
              ثبت‌نام عمومی غیرفعال است؛ فقط مدیر می‌تواند کاربر بسازد.
            </p>
          ) : null}
        </div>

        <p className="mt-5 text-center text-[12px] text-stone">
          نشست شما با کوکی HttpOnly، Secure و SameSite نگهداری می‌شود.
        </p>
      </div>
    </div>
  );
}
