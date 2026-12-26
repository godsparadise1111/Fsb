# استقرار On-prem و عملیات نسخه

این بسته مسیر تکرارپذیر نصب Docker Compose، اعمال migrationهای ثبت‌شده، ساخت backup رمزگذاری‌شده و ارتقا را فراهم می‌کند. هنوز روی میزبان واقعی یا محیط مشتری اجرا/اعتبارسنجی نشده است؛ پیش از تولید باید روی staging و با بازیابی آزمایشی تمرین شود.

## پیش‌نیاز
- Linux با Docker Engine و Docker Compose v2
- ابزار age برای رمزگذاری backup و کلید خصوصی بازیابی‌شده خارج از سرور
- دامنه و TLS termination در reverse proxy مورد اعتماد
- `CORS_ORIGINS` شامل originهای دقیق UI؛ wildcard ممنوع است
- `FSB_METRICS_TOKEN` تصادفی با حداقل ۳۲ کاراکتر برای endpoint متریک
- SMTP قابل دسترس برای worker اعلان‌ها
- فضای پایدار برای volumeهای PostgreSQL و فایل خصوصی

## نصب اولیه
1. فایل .env.onprem.example را به .env کپی کنید.
2. همه مقادیر REPLACE را عوض کنید. رمز JWT و رمز bootstrap مستقل باشند. کلید Outbox را با openssl rand -hex 32 تولید کنید.
3. NEXT_PUBLIC_API_URL باید URL عمومی API با پیشوند /api باشد و FSB_PUBLIC_APP_URL آدرس عمومی وب.
4. AGE_RECIPIENT را با کلید عمومی age تنظیم کنید؛ کلید خصوصی را روی همین سرور نگه ندارید.
5. دستور bash scripts/install-onprem.sh را اجرا کنید.

نصب‌کننده PostgreSQL را آماده می‌کند، ابتدا migration پایه 20261107_000_core_schema_baseline.sql را برای ساخت جداول هسته اعمال می‌کند، سپس migrationهای Tenant و قابلیت‌ها را به ترتیب نام فایل اعمال و checksum آنها را در fsb_schema_migrations ثبت می‌کند، و در پایان API، وب و worker را بالا می‌آورد. این مسیر برای پایگاه‌داده تازه است؛ انتقال پایگاه‌داده قدیمی دارای داده باید با نگاشت Tenant و baseline ledger جداگانه و تحت runbook مهاجرت انجام شود. DB_SYNCHRONIZE=false اجباری است. هیچ migration در زمان startup برنامه اجرا نمی‌شود.

## شبکه و TLS
PostgreSQL فقط در شبکه داخلی Compose قرار دارد و پورت آن منتشر نمی‌شود. API و وب به‌صورت پیش‌فرض فقط روی loopback میزبان bind می‌شوند؛ reverse proxy میزبان باید TLS، محدودیت اندازه درخواست، هدرهای امنیتی و rate limiting را اعمال کند. اگر reverse proxy در کانتینر دیگری است، bind آدرس API/وب را آگاهانه تغییر دهید. CORS در Production فقط به originهای صریح `CORS_ORIGINS` محدود است و wildcard پذیرفته نمی‌شود.

## ارتقا
دستور bash scripts/upgrade-onprem.sh ابتدا از دیتابیس و فایل‌های خصوصی backup رمزگذاری‌شده می‌گیرد، سپس imageها را می‌سازد، migrationهای جدید را با checksum اعمال می‌کند و سرویس‌ها را به‌روز می‌کند. ارتقای نسخه با migration ناسازگار باید release note و برنامه rollback اختصاصی داشته باشد؛ rollback خودکار schema انجام نمی‌شود.

## Backup و بازیابی
- دستور bash scripts/backup-onprem.sh فایل custom-format دیتابیس و آرشیو فایل‌های خصوصی را جداگانه با age رمزگذاری می‌کند و SHA-256 خروجی‌ها را ثبت می‌کند.
- کلید خصوصی age، FSB_OUTBOX_ENCRYPTION_KEY و فایل .env باید در مخزن امن جداگانه نگهداری شوند. از دست‌رفتن کلید Outbox، payload اعلان‌های تحویل‌نشده را غیرقابل رمزگشایی می‌کند.
- بازیابی با تنظیم AGE_IDENTITY به مسیر کلید خصوصی age خارج از سرور و اجرای bash scripts/restore-onprem.sh YYYYMMDDTHHMMSSZ انجام می‌شود؛ اسکریپت checksum را بررسی می‌کند، تأیید صریح می‌گیرد و دیتابیس و فایل خصوصی را جایگزین می‌کند. ابتدا روی محیط ایزوله اجرا کنید و پس از restore، health، دسترسی فایل و ارسال اعلان را بررسی کنید.

## Migration ledger
اسکریپت فقط فایل‌های SQL ثبت‌نشده را اجرا می‌کند. اگر checksum یک فایل قبلاً اعمال‌شده تغییر کرده باشد، اجرا متوقف می‌شود. فایل migration اعمال‌شده را ویرایش نکنید؛ اصلاحات بعدی باید migration جدید باشند. migrationهای قدیمی ممکن است به نگاشت دستی Tenantهای legacy نیاز داشته باشند؛ در صورت خطا، اجرای اجباری یا حذف ledger ممنوع است.

## محدودیت‌ها
- worker با profile به نام `workers` اجرا می‌شود؛ نصب‌کننده این profile را فعال می‌کند. این worker اعلان‌ها، اتوماسیون SLA و بازیابی محافظه‌کارانه Workflow را اجرا می‌کند. بازیابی با `FSB_WORKFLOW_RECOVERY_ENABLED=true` و فاصله پیش‌فرض ۶۰ ثانیه فعال است؛ برای تنظیم آن از `FSB_WORKFLOW_RECOVERY_POLL_MS` استفاده کنید. healthcheck worker فقط پس از heartbeat موفق PostgreSQL سبز می‌شود. SMTP و کلید رمزگذاری Outbox برای worker لازم هستند.
- volumeهای postgres_data و private_files باید در سیاست backup میزبان لحاظ شوند.
- readiness دیتابیس، access log ساخت‌یافته با request ID، متریک‌های پایه Prometheus و rotation لاگ Docker پیاده‌سازی شده‌اند؛ tracing توزیع‌شده، مانیتورینگ منابع میزبان/دیتابیس، هشدار بیرونی و آزمون restore کامل هنوز نیازمند تکمیل‌اند.
- endpoint متریک `GET /api/health/metrics` با `Authorization: Bearer FSB_METRICS_TOKEN` محافظت می‌شود؛ متریک‌ها در حافظه process هستند و باید توسط Prometheus بیرونی scrape شوند.
- اسکریپت‌ها Bash/Linux هستند؛ Windows production host هدف این بسته نیست.