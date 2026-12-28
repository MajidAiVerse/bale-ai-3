#!/usr/bin/env bash
# =====================================================================
# backup.sh — پشتیبان‌گیری از پایگاه داده.
# استفاده:  bash scripts/backup.sh [مسیر-خروجی]
# نکته: فایل خروجی شامل Secretهای رمزنگاری‌شده است؛ آن را امن نگه دارید
#       و برای بازیابی، APP_ENCRYPTION_KEY را نیز نگه دارید.
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

OUT_DIR="${1:-backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$OUT_DIR/dastyar-$STAMP.sql.gz"

DB_URL="${DATABASE_URL:-$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)}"
if [ -z "$DB_URL" ]; then
  echo "DATABASE_URL پیدا نشد." >&2
  exit 1
fi

if command -v pg_dump >/dev/null 2>&1; then
  pg_dump "$DB_URL" --no-owner --no-privileges | gzip -9 > "$FILE"
else
  echo "pg_dump نصب نیست؛ از مسیر docker:" >&2
  docker compose exec -T postgres pg_dump -U postgres app_db | gzip -9 > "$FILE"
fi

echo "پشتیبان ساخته شد: $FILE"
echo "هشدار: بدون APP_ENCRYPTION_KEY این پشتیبان قابل استفاده نیست."
ls -lh "$FILE"
