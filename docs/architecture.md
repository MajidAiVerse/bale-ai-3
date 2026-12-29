# معماری «دستیار من»

## ۱. نمای کلی

```
                        ┌──────────────────────────────┐
  کاربر وب ───────────▶ │  Next.js (Web)               │
                        │  REST + SSE streaming        │
                        └───────────────┬──────────────┘
                                        │  AI Orchestrator (تنها نقطه فراخوانی مدل)
                                        ▼
  کاربر بله ──HTTPS──▶ /api/bale/webhook/[secret]      ┌─────────────────┐
        │              اعتبارسنجی + Dedup + ذخیره      │  AI Provider    │
        │                       │                      │  (OpenAI-compat)│
        │                       ▼                      └─────────────────┘
        │              ┌──────────────────┐
        │              │ PostgreSQL        │  صف پایدار job_records (SKIP LOCKED)
        │              │ conversations     │  outbox_messages (خروجی بله)
        │              │ messages          │  processed_updates (Dedup)
        │              │ *_settings        │  audit_logs
        └──────────────│ setup_state       │
                       └────────┬─────────┘
                                │ claim / complete / retry
                                ▼
                       ┌──────────────────┐        ┌──────────────┐
                       │ Worker (جدا)      │ ◀────▶ │ Redis        │
                       │ src/worker.ts     │        │ اعلان تنظیمات│
                       └────────┬──────────┘        │ قفل Poller   │
                                │                   └──────────────┘
                                ▼
                       Bale Client ──HTTPS──▶ https://tapi.bale.ai/bot<TOKEN>/<METHOD>
```

## ۲. تصمیم‌های کلیدی

### ۲.۱ یک منطق AI، دو کانال
`AiOrchestrator` تنها نقطه‌ای است که Provider را می‌سازد، Context را می‌سازد و پاسخ را برمی‌گرداند. هیچ ماژول دیگری مستقیم به Endpoint مدل دست نمی‌زند؛ تعویض Provider فقط با تغییر `src/modules/ai/provider.ts` انجام می‌شود.

### ۲.۲ جداسازی هویت و Context
- گفتگوهای وب با `channel='web'` و `userId` ذخیره می‌شوند.
- گفتگوهای بله با `channel='bale'` و `externalKey=chatId` ذخیره می‌شوند و `userId` ندارند.
- هیچ کوئری‌ای دادهٔ دو کانال یا دو کاربر را با هم نمی‌آمیزد؛ `chat_id` هرگز به‌عنوان احراز هویت وب استفاده نمی‌شود.
- Context فقط از همان `conversation_id` ساخته می‌شود.

### ۲.۳ صف پایدار به‌جای حافظه
Queue با PostgreSQL و `FOR UPDATE SKIP LOCKED` پیاده شده است:
- بعد از Restart از بین نمی‌رود (Jobها در دیتابیس‌اند).
- چند Worker هم‌زمان بدون تداخل کار می‌کنند.
- Jobهای رهاشدهٔ یک Worker مرده با `reclaimStaleJobs` به صف برمی‌گردند.
- Retry با Exponential Backoff + Jitter و سقف تلاش.

> **نکتهٔ شفاف:** در معماری پیشنهادیِ پرامپت از Redis + BullMQ نام برده شده بود. در این پیاده‌سازی صف روی PostgreSQL است تا:
> ۱) هیچ وابستگی اجباری به Redis نداشته باشیم (Redis اختیاری است)،
> ۲) تراکنش بین ثبت پیام و ثبت Job اتمیک بماند،
> ۳) بازیابی پس از Crash بدون سرویس اضافه تضمین شود.
> Redis همچنان برای اعلان فوری تغییر تنظیمات و قفل Long Polling استفاده می‌شود. جایگزینی با BullMQ فقط نیاز به پیاده‌سازی دو تابع `enqueue` و `claimNext` دارد.

### ۲.۴ تنظیمات Runtime
`src/lib/settings.ts` یک کش چندثانیه‌ای روی چهار جدول تنظیمات دارد. با هر نوشتن:
1. کش محلی باطل می‌شود،
2. پیامی در کانال Redis `settings:invalidate` منتشر می‌شود،
3. Worker با اشتراک در همان کانال کش خود را باطل می‌کند.
حتی بدون Redis، TTL پنج‌ثانیه‌ای خودکار تغییرات را اعمال می‌کند → **بدون Build و بدون Restart.**

## ۳. جریان پردازش پیام

### وب
```
User → POST /api/conversations/[id]/messages
     → Zod validation + Rate limit
     → ذخیره پیام کاربر (RECEIVED)
     → AiOrchestrator.streamReply (SSE) یا generateReply (JSON)
     → ذخیره پاسخ (SENT / FAILED)
     → پاسخ به کاربر
```
در حالت خطا، متن فارسی به کاربر نمایش داده می‌شود و جزئیات فنی فقط در لاگِ Sanitized می‌نشیند. دکمهٔ «تلاش مجدد» با پرچم `regenerate` پاسخ را دوباره می‌سازد **بدون** اینکه پیام کاربر تکرار شود.

### بله
```
Bale → POST /api/bale/webhook/<secret>
     → مقایسهٔ Hash مسیر با setup_state (ناموفق ⇒ 404)
     → markUpdateProcessed  (UNIQUE (channel, source, update_id))
     → ingestUpdate: ساخت/یافتن گفتگو + ذخیره پیام ورودی
     → enqueue("bale.inbound")
     → پاسخ 200 سریع
──────────────────────────────────────────────
Worker → claimNext → sendChatAction(typing) → AI Orchestration
       → نوشتن پاسخ در outbox_messages
       → drainOutbox: محدودیت نرخ + تقسیم ۴۰۹۶ کاراکتری + sendMessage
       → علامت‌گذاری SENT / RETRYING / FAILED
```

### وضعیت پیام‌ها
`RECEIVED → QUEUED → PROCESSING → SENT | FAILED | RETRYING`
همه در ستون `status` جدول `messages` و `outbox_messages` ثبت می‌شوند.

## ۴. لاگ ساختاریافته
`src/lib/logger.ts` خروجی JSON با `ts`, `level`, `msg`, `requestId`, `correlationId` می‌دهد. هر کلیدی که با الگوی `token|password|secret|api_key|…` مطابقت داشته باشد حذف می‌شود و متن پیام‌ها فقط با `DEBUG_LOG_CONTENT=true` خارج از Production ثبت می‌شود.

## ۵. سلامت و آمادگی
- `GET /api/health` → liveness همهٔ اجزا (DB، Redis، Worker، AI، Bale، Setup)
- `GET /api/ready` → فقط وقتی 200 می‌دهد که دیتابیس پاسخ دهد، AI پیکربندی شده باشد و Setup در وضعیت `READY` باشد.
- وضعیت کلی `READY → DEGRADED` می‌شود اگر Worker یا یکی از اتصال‌ها از کار بیفتد.
