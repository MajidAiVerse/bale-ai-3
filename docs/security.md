# امنیت و حریم خصوصی

## ۱. نگهداری Secretها

| Secret | ذخیره‌سازی | نمایش |
| --- | --- | --- |
| `API Key` مدل | `ai_provider_settings.api_key_enc` با **AES-256-GCM** | فقط ماسک (`sk-••••••••abcd`) |
| `Bot Token` بله | `bale_settings.bot_token_enc` با AES-256-GCM | فقط ماسک |
| `Webhook Secret` | `setup_state.webhook_secret_hash` (SHA-256) + نسخهٔ رمزنگاری‌شده فقط برای ثبت مجدد | هرگز برگردانده نمی‌شود |
| `APP_ENCRYPTION_KEY` | فقط Environment Variable | هرگز در کد، لاگ یا پاسخ API |

- کلید رمزنگاری صرفاً از `APP_ENCRYPTION_KEY` خوانده می‌شود؛ ۳۲ بایت base64.
- اگر `apiKey` هنگام ذخیره خالی باشد، **مقدار قبلی حفظ می‌شود**.
- API Key کامل هرگز به فرانت‌اند برنمی‌گردد.
- لاگ‌ها کلیدهایی را که با الگوی `token|password|secret|api_key|authorization|…` مطابقت دارند `[redacted]` می‌کنند.

> ⚠️ **هشدار پشتیبان‌گیری:** بدون `APP_ENCRYPTION_KEY`، Secretهای داخل پشتیبان قابل بازیابی نیستند. این کلید را جدا از دیتابیس نگه دارید.

## ۲. احراز هویت و نشست

- رمز عبور با **Argon2id** (`memoryCost=19456`, `timeCost=2`, `parallelism=1`).
- نشست با کوکی `HttpOnly`، `Secure` (در Production)، `SameSite=Lax` و مسیر `/`.
- در دیتابیس فقط **Hash** توکن نشست (`sha256`) ذخیره می‌شود؛ دانستن توکن کافی نیست.
- خروج، نشست را از دیتابیس حذف و کوکی را پاک می‌کند.
- نقش‌ها: `ADMIN` و `USER`. کاربر عادی فقط به گفتگوهای خودش دسترسی دارد (کنترل `userId` روی همهٔ کوئری‌ها).
- آخرین مدیر قابل حذف نیست و مدیر نمی‌تواند دسترسی خودش را محدود کند.

## ۳. محافظت در برابر Brute Force و Rate Limit

- ورود: سقف **۸ تلاش در ۱۰ دقیقه** به‌ازای IP و به‌ازای ایمیل (قابل تنظیم از پنل).
- وب‌چت: سقف پیام کاربر در دقیقه (پیش‌فرض ۲۰، قابل تنظیم).
- وب‌هوک: سقف ۳۰۰ درخواست در دقیقه به‌ازای IP؛ پاسخ 429 در صورت عبور.
- مسیرهای مدیر پشت `requireAdmin` هستند و حتی خواندن تنظیمات بدون نشست ممکن نیست.

## ۴. Webhook

- مسیر شامل Secret تصادفی **۲۵۶ بیتی** است؛ توکن بازو در URL نیست.
- فقط Hash ذخیره می‌شود؛ مقایسه با `timingSafeEqual`.
- Secret نامعتبر → **404** (نه 403) تا مسیر قابل کشف نباشد.
- اعتبارسنجی + ثبت + Dedup سریع انجام می‌شود و پردازش سنگین به Worker منتقل می‌شود.

## ۵. کنترل ورودی و حملات

- همهٔ ورودی‌ها با **Zod** اعتبارسنجی می‌شوند (طول، قالب، محدودهٔ عددی).
- دسترسی SQL با **Drizzle/Parameterized Query** است؛ هیچ ساختار رشته‌ای از کاربر در SQL وارد نمی‌شود.
- **XSS**: خروجی در React escape می‌شود؛ `dangerouslySetInnerHTML` فقط برای اسکریپت داخلی تم کاربرد دارد.
- **CSRF**: کوکی `SameSite=Lax` + همهٔ عملیات حساس POST/PATCH با `Content-Type: application/json` (پیش‌شرط CORS ساده) + نبودِ state-changing GET.
- **Session Fixation**: با هر ورود شناسهٔ نشست تازه ساخته می‌شود.
- **Clickjacking / MIME**: `X-Frame-Options: DENY` و `X-Content-Type-Options: nosniff`.

## ۶. هدرهای امنیتی (`src/middleware.ts`)

```
Content-Security-Policy: default-src 'self'; frame-ancestors <ALLOWED_FRAME_ORIGINS>; object-src 'none'; …
Cross-Origin-Resource-Policy: cross-origin            (یا same-origin وقتی embedding خاموش است)
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload   (فقط Production و HTTPS)
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
X-Content-Type-Options: nosniff
```

**نکتهٔ حیاتی دربارهٔ `ERR_BLOCKED_BY_RESPONSE`:**
وقتی اپلیکیشن داخل iframe نمایش داده می‌شود، مرورگر **origin والد** را با `frame-ancestors` و `X-Frame-Options` چک می‌کند. در محیط پیش‌نمایش، آدرس iframe گاهی `https://<id>.arena.site` است در حالی که والد `https://arena.ai` است؛ بنابراین پیش‌فرض، فهرست مجاز شامل `arena.ai`، `*.arena.ai`، `arena.site`، `*.arena.site`، `*.staging.arena.site`، `huggingface.co` و `*.static.hf.space` است.

برای استقرار اختصاصی خودتان در `.env` تنظیم کنید:

```
ALLOWED_FRAME_ORIGINS=https://your-domain.com        # یا خالی برای ممنوعیت کامل frame
```

وقتی مقدار خالی باشد، `frame-ancestors 'none'` و `X-Frame-Options: DENY` و `Cross-Origin-Opener-Policy: same-origin` فعال می‌شوند. هنگامی که allowlist فعال است، **هیچ** `X-Frame-Options` و **هیچ** `COOP` ارسال نمی‌شود، چون این دو هدر در برخی مرورگرها علاوه بر CSP اجرا شده و allowlist را باطل می‌کنند.
```

## ۷. حریم خصوصی داده‌ها

- متن پیام‌ها به‌صورت پیش‌فرض در لاگ نوشته نمی‌شود؛ فقط با `DEBUG_LOG_CONTENT=true` و خارج از Production.
- Audit Log مقادیر قبلی/جدید Secretها را ثبت نمی‌کند (نگاشت `scrub` کلیدهای حساس را `[redacted]` می‌کند).
- حذف گفتگو: Soft Delete در `conversations` + حذف فیزیکی پیام‌های آن.
- حذف حساب: از پنل کاربران (Admin) یا با `DELETE /api/admin/users?id=<خودم>`؛ تمام گفتگوها و پیام‌های کاربر cascade حذف می‌شوند.
- `.env` در `.gitignore` است و `.env.example` هیچ Secret واقعی ندارد.

## ۸. پشتیبان‌گیری امن

```bash
bash scripts/backup.sh      # خروجی شامل Secretهای رمزنگاری‌شده است
```
- فایل پشتیبان را رمزنگاری‌شده و در جای امن نگه دارید.
- `APP_ENCRYPTION_KEY` را **جدا** از پشتیبان نگه دارید؛ هر دو با هم لازم‌اند.

## ۹. محدودیت‌های عمومی

- هیچ درخواستی به `web.bale.ai`، `@ai_bot` یا Endpoint غیرمستند هوش مصنوعی بله ارسال نمی‌شود.
- هیچ API Key یا توکنی در کد، Git، لاگ، مرورگر، پاسخ API یا پیام خطا قرار ندارد.
