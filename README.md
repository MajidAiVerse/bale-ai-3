# دستیار من

وب‌اپلیکیشن فارسی و راست‌چین برای گفت‌وگوی مستقیم کاربر با یک دستیار هوش مصنوعی، **و** گفت‌وگو با همان دستیار از طریق بازوی رسمی پیام‌رسان بله.
منطق هوش مصنوعی فقط یک‌بار و در بک‌اند پیاده شده است: وب‌چت و بازوی بله هر دو از یک سرویس **AI Orchestration** استفاده می‌کنند، اما هویت کاربران، گفتگوها و پیام‌های هر کانال کاملاً جدا و امن می‌مانند.

---

## ۱. پیش‌نیازها

| مورد | نسخه |
| --- | --- |
| Node.js | ۲۲ یا بالاتر |
| PostgreSQL | ۱۵+ |
| Redis | ۷+ (اختیاری، برای اعلان فوری تغییر تنظیمات و قفل Poller) |
| Docker و Docker Compose | آخرین نسخه (روش پیشنهادی) |
| دامنهٔ HTTPS | الزامی برای فعال‌سازی Webhook در محیط Production |

## ۲. نصب قدم‌به‌قدم

### روش A — Docker Compose (پیشنهادی)

```bash
# ۱) پیش‌نیازها و Secretهای تصادفی
bash scripts/bootstrap.sh

# ۲) آدرس عمومی و HTTPS را در .env تنظیم کنید
#    APP_BASE_URL=https://assistant.example.com

# ۳) اجرا (Migrationها به‌صورت خودکار اجرا می‌شوند)
docker compose up -d --build

# ۴) مشاهدهٔ لاگ
docker compose logs -f web worker
```

### روش B — اجرای محلی

```bash
bash scripts/bootstrap.sh     # ساخت .env و کلید رمزنگاری
# DATABASE_URL را با نشانی پایگاه داده اختصاصی خود تنظیم کنید.
npm ci
npm run db:push          # اعمال Migrationها
npm run dev                   # وب
npm run worker         # کارگر پردازش (در ترمینال دوم)
```

### روش C — اسکریپت نصب ساده‌تر

اسکریپت `scripts/bootstrap.sh` همهٔ پیش‌نیازها را بررسی می‌کند، `APP_ENCRYPTION_KEY` و رمز پایگاه داده را تصادفی می‌سازد و فایل‌های تنظیمات را آماده می‌کند. برای اجرای محلی، پس از تنظیم DATABASE_URL از npm run db:push استفاده کنید.

## ۳. راه‌اندازی (Setup Wizard)

1. مرورگر را به `https://دامنه-شما/setup` ببرید.
2. **مرحلهٔ ۱ — پیش‌نیازها:** وضعیت PostgreSQL، Redis، Worker، `APP_BASE_URL` و HTTPS.
3. **مرحلهٔ ۲ — حساب مدیر:** نام، ایمیل و رمز قوی (با Argon2id ذخیره می‌شود).
4. **مرحلهٔ ۳ — موتور پاسخ‌گویی:** `Base URL`، `API Key`، `Model`، System Prompt و پارامترهای پیشرفته؛ دکمهٔ «آزمایش اتصال» کمینهٔ مصرف را دارد.
5. **مرحلهٔ ۴ — اتصال به بله:** `Bot Token` بازو، انتخاب Webhook یا Long Polling، نمایش Webhook URL بدون افشای Secret و آزمایش توکن با `getMe`.
6. **مرحلهٔ ۵ — فعال‌سازی:** دکمهٔ «ذخیره و فعال‌سازی» به‌ترتیب `getMe`، `setWebhook` و `getWebhookInfo` را اجرا می‌کند و سیستم را `READY` می‌کند — **بدون تغییر کد، Build مجدد یا Restart دستی.**

> ⚠️ **نکتهٔ مهم:** توکن بازو فقط پیام‌ها را منتقل می‌کند و موتور هوش مصنوعی نیست. اگر فقط `Bot Token` وارد شده باشد، سیستم `READY` نمی‌شود و رابط کاربری صریحاً می‌گوید «هوش مصنوعی هنوز تنظیم نشده است».

## ۴. تست‌ها و کنترل کیفیت

```bash
npx vitest run        # تست واحد و یکپارچه‌سازی (بدون نیاز به API Key واقعی)
npm run lint
npx next typegen && npx tsc --noEmit --pretty false
npm run build
```

## ۵. پشتیبان‌گیری و بازیابی

```bash
bash scripts/backup.sh
bash scripts/restore.sh backups/dastyar-YYYYmmdd-HHMMSS.sql.gz
```

> ⚠️ **هشدار:** بدون `APP_ENCRYPTION_KEY`، Secretهای ذخیره‌شده در پشتیبان قابل بازیابی نیستند. این کلید را جداگانه و امن نگه دارید.

## ۶. ساختار پروژه

```
src/
  app/                  صفحات و Route Handlerها
    setup/              Wizard پنج‌مرحله‌ای راه‌اندازی
    chat/               وب‌چت
    admin/              پنل مدیریت
    api/                REST داخلی
  components/           AppShell (کنسول وضعیت) و عناصر UI
  lib/                  crypto, settings, auth, logger, ratelimit, split-text, http
  modules/
    ai/                 Provider abstraction + AI Orchestrator
    bale/               Bale Client (HTTP رسمی) + یکپارچه‌سازی + Webhook Secret
    jobs/               صف شغل پایدار
    audit/              گزارش تغییرات بدون Secret
  db/                   Drizzle schema و اتصال
  worker.ts             فرایند جداگانهٔ کارگر
docs/                   معماری، امنیت، استقرار، راهنمای مدیر، یکپارچه‌سازی بله
```

## ۷. مستندات

- [`docs/architecture.md`](docs/architecture.md) — معماری و جریان پردازش پیام
- [`docs/bale-integration.md`](docs/bale-integration.md) — اتصال رسمی به بله و موارد مغایر با پرامپت
- [`docs/security.md`](docs/security.md) — امنیت و حریم خصوصی
- [`docs/deployment.md`](docs/deployment.md) — استقرار، به‌روزرسانی و عیب‌یابی
- [`docs/admin-guide.md`](docs/admin-guide.md) — راهنمای پنل مدیریت
- [`openapi.yaml`](openapi.yaml) — مشخصات APIهای داخلی

## ۸. نسخه آزمایشی و شاخه‌بندی
- `MAIN` نسخه مرجع اولیه؛ `DEVELOP` اصلاحات و QA. هیچ انتشار خودکار Production فعال نیست.
- یک PostgreSQL مستقل، حساب و توکن تست و آدرس loopback استفاده کنید. دسترسی عمومی به Setup پیش از ساخت مدیر ندهید.
- `db/schema.sql` فقط DDL استخراج‌شده از Drizzle است (بدون ردیف یا Secret).
- `BALE_TEST_BASE_URL=http://127.0.0.1:9099` **فقط** برای تست با شبیه‌ساز محلی است؛ در تست توکن واقعی وارد نکنید و در محیط عملیاتی این متغیر را حذف کنید.
- `npm run smoke` روی پایگاه داده کاملاً تازه و سرویس Web+Worker اجرا می‌شود و تنظیمات ساختگی ایجاد می‌کند. تست را روی اطلاعات عملیاتی اجرا نکنید.
- در ارسال غیرقابل‌تشخیص پس از قطعی، Outbox به جای ارسال مجدد کورکورانه، مورد را FAILED ثبت می‌کند. بررسی مدیر پیش از ارسال مجدد لازم است.
- پیش از اتصال به Team Manager، با Bot تست واقعی و مسیر AI مجاز، Webhook یا Polling و سیاست دسترسی را تأیید کنید.
