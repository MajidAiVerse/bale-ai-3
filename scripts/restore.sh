#!/usr/bin/env bash
# =====================================================================
# restore.sh — بازیابی پایگاه داده از فایل پشتیبان.
# استفاده:  bash scripts/restore.sh backups/dastyar-YYYYmmdd-HHMMSS.sql.gz
# پیش‌نیاز: APP_ENCRYPTION_KEY باید دقیقاً همان مقدار زمان پشتیبان را داشته باشد.
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

FILE="${1:-}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "فایل پشتیبان معتبر نیست." >&2
  exit 1
fi

DB_URL="${DATABASE_URL:-$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)}"
echo "بازیابی از: $FILE"
read -r -p "آیا مطمئنید؟ داده‌های فعلی جایگزین می‌شوند (yes/no): " ANSWER
[ "$ANSWER" = "yes" ] || { echo "لغو شد."; exit 1; }

if command -v psql >/dev/null 2>&1; then
  gunzip -c "$FILE" | psql "$DB_URL" --quiet
else
  gunzip -c "$FILE" | docker compose exec -T postgres psql -U postgres app_db --quiet
fi

echo "بازیابی کامل شد. سرویس‌ها را راه‌اندازی کنید:"
echo "  docker compose up -d --build"
