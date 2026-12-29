# استقرار، به‌روزرسانی و عیب‌یابی

## ۱. استقرار روی سرور و دامنهٔ HTTPS

```bash
git clone <مخزن> /opt/dastyar && cd /opt/dastyar
bash scripts/bootstrap.sh
nano .env          # APP_BASE_URL=https://assistant.example.com
docker compose up -d --build
docker compose ps  # همه باید healthy باشند
```

- `APP_BASE_URL` باید با دامنهٔ عمومی یکسان باشد و **HTTPS** باشد.
- پورت‌های پشتیبانی‌شده وب‌هوک بله: **443** و **88** (پیش‌فرض 443).
- پشت سرور معکوس (nginx/caddy) باید `/api/bale/webhook/*` و تمام مسیرها را به پورت 3000 فوروارد کند و هدرهای امنیتی را حفظ کند.
- `docker compose` خودش `drizzle-kit push` را هنگام بالا آمدن `web` اجرا می‌کند → **Migration خودکار**.

### نمونهٔ nginx

```nginx
server {
  listen 443 ssl http2;
  server_name assistant.example.com;
  # ssl_certificate ...;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
  }
  location ~ ^/api/conversations/[^/]+/messages$ {
    proxy_pass http://127.0.0.1:3000;
    proxy_buffering off;          # لازم برای Streaming پاسخ
    proxy_read_timeout 180s;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

## ۲. به‌روزرسانی بدون از دست رفتن تنظیمات

```bash
bash scripts/backup.sh                 # همیشه اول پشتیبان
git pull
docker compose build --no-cache web
docker compose up -d
docker compose logs -f web | head -50
```

- همهٔ تنظیمات در **دیتابیس** است، نه در متغیرهای محیطی (به‌جز کلید رمزنگاری و آدرس دامنه).
- بنابراین `build` مجدد هیچ تنظیمی را از بین نمی‌برد.
- `APP_ENCRYPTION_KEY` و `DATABASE_URL` را بعد از به‌روزرسانی تغییر ندهید، وگرنه Secretهای ذخیره‌شده باز نمی‌شوند.

## ۳. پشتیبان‌گیری و بازیابی

```bash
bash scripts/backup.sh                                  # ساخت پشتیبان
bash scripts/restore.sh backups/dastyar-XXXX.sql.gz      # بازیابی
```

> ⚠️ بدون `APP_ENCRYPTION_KEY`، Secretهای پشتیبان قابل بازیابی نیستند.

## ۴. عیب‌یابی خطاهای رایج

### الف) AI
| علامت | علت محتمل | اقدام |
| --- | --- | --- |
| «هوش مصنوعی هنوز تنظیم نشده است» | فقط Bot Token وارد شده | تب «هوش مصنوعی» ← Base URL، API Key، Model |
| `401/403` در آزمایش اتصال | کلید نادرست یا باطل | کلید را دوباره وارد کنید (خالی = حفظ مقدار قبلی) |
| `429` | سقف نرخ سرویس | مدتی صبر کنید؛ Backoff خودکار انجام می‌شود |
| Timeout | مدل کند یا آدرس نادرست | `requestTimeout` را زیاد کنید و Base URL را بررسی کنید |
| خطای مدار باز | ۵ خطای پیاپی | ۳۰ ثانیه صبر کنید یا «آزمایش اتصال» را بزنید |

### ب) Webhook
| علامت | علت محتمل | اقدام |
| --- | --- | --- |
| 404 روی وب‌هوک | Secret نادرست یا تغییرکرده | «ثبت مجدد Webhook» را بزنید |
| وب‌هوک ثبت نشده | `APP_BASE_URL` غیرHTTPS | دامنهٔ HTTPS تنظیم کنید و دوباره فعال‌سازی کنید |
| پیام بله نمی‌رسد | بازو در حالت Polling است یا Worker خاموش | وضعیت را در داشبورد ببینید |

### ج) Worker
| علامت | علت محتمل | اقدام |
| --- | --- | --- |
| لامپ «کارگر پردازش» قرمز | فرایند Worker اجرا نیست | `npx tsx src/worker.ts` یا `docker compose up -d worker` |
| شغل‌های DEAD | خطای پیاپی | علت را در تب «شغل‌ها» ببینید و «تلاش مجدد» بزنید |
| پیام خروجی FAILED | محدودیت نرخ یا توکن نامعتبر | `getMe` را آزمایش و نرخ ارسال را تنظیم کنید |

### د) HTTPS
| علامت | علت محتمل | اقدام |
| --- | --- | --- |
| فعال‌سازی متوقف شد | دامنه HTTP است | `APP_BASE_URL` را `https://` کنید |
| HSTS نیست | `NODE_ENV` تولید نیست | در Production اجرا کنید |

## ۵. مشاهدهٔ لاگ

```bash
docker compose logs -f web worker | grep -i error
curl -s https://assistant.example.com/api/health | jq
curl -s https://assistant.example.com/api/ready  | jq
```

همهٔ لاگ‌ها JSON با `requestId` و `correlationId` هستند و هیچ Secret یا متن پیامی در آن‌ها نیست.
