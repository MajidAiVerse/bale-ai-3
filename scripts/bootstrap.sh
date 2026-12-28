#!/usr/bin/env bash
# =====================================================================
# bootstrap.sh — پیش‌نیازها را بررسی و Secretهای تصادفی را می‌سازد.
# استفاده:  bash scripts/bootstrap.sh
# =====================================================================
set -euo pipefail
umask 077

cd "$(dirname "$0")/.."

say() { printf '\033[36m%s\033[0m\n' "$*"; }
ok()  { printf '\033[32m  ✓ %s\033[0m\n' "$*"; }
bad() { printf '\033[31m  ✗ %s\033[0m\n' "$*"; }

say "۱) بررسی پیش‌نیازها"

command -v node >/dev/null 2>&1 && ok "Node.js $(node -v)" || bad "Node.js نصب نیست"
command -v npm  >/dev/null 2>&1 && ok "npm $(npm -v)"        || bad "npm نصب نیست"
command -v docker >/dev/null 2>&1 && ok "Docker"              || bad "Docker نصب نیست (برای docker compose لازم است)"

if command -v psql >/dev/null 2>&1; then
  if pg_isready -q 2>/dev/null; then ok "PostgreSQL در دسترس است"; else bad "PostgreSQL پاسخ نمی‌دهد"; fi
else
  say "  (psql پیدا نشد؛ از طریق Docker استفاده می‌شود)"
fi

say "۲) ساخت فایل .env در صورت نبود"
if [ ! -f .env ]; then
  cp .env.example .env
  ok ".env از روی .env.example ساخته شد"
else
  ok ".env از قبل موجود است (دست نخورد)"
fi

set_env() {
  local key="$1" value="$2"
  if grep -q "^${key}=" .env; then
    if [ -z "$(grep "^${key}=" .env | cut -d= -f2-)" ]; then
      # only fill empty values — never overwrite an existing secret
      sed -i.bak "s|^${key}=.*|${key}=${value}|" .env && rm -f .env.bak
      ok "${key} تولید شد"
    else
      ok "${key} از قبل مقدار دارد"
    fi
  else
    printf '%s=%s\n' "$key" "$value" >> .env
    ok "${key} اضافه شد"
  fi
}

say "۳) تولید Secretهای تصادفی"

# APP_ENCRYPTION_KEY در .env.local نوشته می‌شود نه .env؛ چون بعضی پلتفرم‌ها
# .env را هنگام هر استقرار بازنویسی می‌کنند و کلید از بین می‌رود.
if grep -q "^APP_ENCRYPTION_KEY=." .env.local 2>/dev/null; then
  ok "APP_ENCRYPTION_KEY از قبل در .env.local موجود است"
else
  if command -v openssl >/dev/null 2>&1; then
    KEY="$(openssl rand -base64 32)"
  else
    KEY="$(head -c 32 /dev/urandom | base64 | tr -d '\n')"
  fi
  printf '\n# توسط scripts/bootstrap.sh ساخته شد — پشتیبان بگیرید.\nAPP_ENCRYPTION_KEY=%s\n' "$KEY" >> .env.local
  ok "APP_ENCRYPTION_KEY در .env.local ساخته شد"
fi

if command -v openssl >/dev/null 2>&1; then
  set_env POSTGRES_PASSWORD "$(openssl rand -hex 24)"
else
  set_env POSTGRES_PASSWORD "$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | cut -c1-24)"
fi

if ! grep -q "^APP_BASE_URL=https://" .env; then
  say "  ! APP_BASE_URL هنوز HTTPS نیست؛ پیش از فعال‌سازی وب‌هوک آن را تنظیم کنید."
fi

say "۴) نصب وابستگی‌ها"
npm ci --silent

say "۵) آماده‌سازی پایگاه داده"
# Compose applies the schema against its own service URL when web starts.
# Apply locally only when explicitly selected and DATABASE_URL is correct.
if [ "${1:-}" = "--local" ]; then
  npm run db:push
fi

cat <<'MSG'

  راه‌اندازی کامل:
      docker compose up -d --build

  یا در حالت توسعه (نیازمند PostgreSQL و Redis محلی):
      npm run dev
      npx tsx src/worker.ts

  سپس: http://localhost:3000/setup

  هشدار: بدون APP_ENCRYPTION_KEY، Secretهای پشتیبان‌گیری‌شده قابل بازیابی نیستند.
MSG
