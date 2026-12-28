"use client";

import type { ReactNode } from "react";

export type Tone = "ok" | "warn" | "bad" | "idle";

const TONES: Record<Tone, { fg: string; bg: string; label?: string }> = {
  ok: { fg: "#0E7C7B", bg: "color-mix(in srgb, #0E7C7B 14%, transparent)" },
  warn: { fg: "#C97A0E", bg: "color-mix(in srgb, #C97A0E 16%, transparent)" },
  bad: { fg: "#9B2226", bg: "color-mix(in srgb, #9B2226 14%, transparent)" },
  idle: { fg: "#8C8478", bg: "color-mix(in srgb, #8C8478 14%, transparent)" },
};

/** Status is always carried by text as well as colour. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  const t = TONES[tone];
  return (
    <span
      className="micro inline-flex items-center gap-1.5 rounded-full px-2.5 py-1"
      style={{ color: t.fg, background: t.bg }}
    >
      <Star filled color={t.fg} />
      {children}
    </span>
  );
}

/** Eight-point star used as the status lamp — the kashi-kari motif. */
export function Star({
  size = 10,
  color = "currentColor",
  filled = true,
}: {
  size?: number;
  color?: string;
  filled?: boolean;
}) {
  const s = size / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flex: "none" }}>
      <g
        fill={filled ? color : "none"}
        stroke={color}
        strokeWidth={filled ? 0 : 2}
        opacity={filled ? 1 : 0.55}
      >
        <rect x="5" y="5" width="14" height="14" />
        <rect x="5" y="5" width="14" height="14" transform="rotate(45 12 12)" />
      </g>
    </svg>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      aria-label="در حال پردازش"
      className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent"
      style={{ width: size, height: size }}
    />
  );
}

export function Label({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold">
      {children}
      {hint ? <Hint text={hint} /> : null}
    </span>
  );
}

/** Tooltip for Base URL / API Key / Model / Bot Token explanations. */
export function Hint({ text }: { text: string }) {
  return (
    <span className="group relative inline-flex">
      <span
        aria-hidden
        className="grid h-4 w-4 place-items-center rounded-full border border-current text-[10px] font-bold opacity-60"
      >
        ؟
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute top-6 right-1/2 z-50 w-56 translate-x-1/2 rounded-lg bg-ink px-3 py-2 text-[12px] font-normal leading-relaxed text-paper opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

export function Field({
  label,
  hint,
  children,
  error,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  error?: string;
}) {
  return (
    <label className="block">
      <span className="flex items-center gap-1.5 text-[13px] font-semibold">
        {label}
        {hint ? <Hint text={hint} /> : null}
      </span>
      <span className="mt-1.5 block">{children}</span>
      {error ? (
        <span className="mt-1 block text-[12px] font-medium text-pom">{error}</span>
      ) : null}
    </label>
  );
}

export function Notice({
  tone = "idle",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  const t = TONES[tone];
  return (
    <div
      className="flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-[13px] leading-relaxed"
      style={{ background: t.bg, color: t.fg, border: `1px solid ${t.fg}33` }}
      role="status"
    >
      <span className="mt-1">
        <Star size={11} color={t.fg} />
      </span>
      <span className="flex-1 font-medium">{children}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  image,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  image?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt=""
          className="mb-6 h-40 w-40 rounded-full object-cover opacity-90"
          style={{ mixBlendMode: "multiply" }}
        />
      ) : null}
      <h3 className="text-lg">{title}</h3>
      <p className="mt-2 max-w-sm text-[14px] text-stone">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function SectionTitle({
  kicker,
  title,
  description,
}: {
  kicker: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="mb-6">
      <div className="micro text-turq">{kicker}</div>
      <h2 className="mt-1 text-2xl">{title}</h2>
      {description ? (
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-ink-2 dark:text-cream/70">
          {description}
        </p>
      ) : null}
    </div>
  );
}
