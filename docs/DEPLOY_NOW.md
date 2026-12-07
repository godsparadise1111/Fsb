# استقرار F-S روی سرور (قدم‌به‌قدم)

این راهنما برای **یک سرور Ubuntu با Docker** است و با اسکریپت `scripts/ops/deploy.sh` کار می‌کند. توضیح عمیق‌تر هر مرحله در `DEPLOYMENT_RUNBOOK.md` است. اسکریپت در **اولین خطا می‌ایستد** و هیچ چیزی را حذف نمی‌کند.

## ۰. کد کدام branch؟
- بعد از merge شدن PR: `main`.
- قبل از merge (آزمایش روی Staging): `git checkout phase-6-8-12-features`.
- برای محیط واقعی با داده مشتری، فقط بعد از سبز شدن CI و یک دور موفق روی Staging.

## ۱. آماده‌سازی سرور
```bash
sudo apt update && sudo apt install -y docker.io docker-compose-v2 git curl age openssl
sudo usermod -aG docker "$USER"      # بعد از این یک بار خارج و دوباره وارد شوید
git clone https://github.com/godsparadise1111/Fsb.git /opt/fsb && cd /opt/fsb
```
اگر دیسک جدا برای داده دارید: mount کنید روی `/srv/fsb-data` و `sudo bash scripts/ops/prepare-data-disk.sh production` (یا `staging`) را اجرا کنید؛ بعد در `.env` مقدار `FSB_DATA_DIR=/srv/fsb-data/production` را بگذارید.

یک جفت کلید بکاپ بسازید (**کلید خصوصی را خارج از سرور نگه دارید**):
```bash
age-keygen -o ~/fsb-backup.key     # خط "public key: age1..." را یادداشت کنید و فایل را به جای امن ببرید
```

## ۲. فایل `.env`
```bash
cp .env.example .env && chmod 600 .env
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "JWT_SECRET=$(openssl rand -hex 32)"
echo "BOOTSTRAP_TOKEN=$(openssl rand -hex 24)"
echo "FSB_OUTBOX_ENCRYPTION_KEY=$(openssl rand -hex 32)"
echo "FSB_METRICS_TOKEN=$(openssl rand -hex 24)"
```
مقادیر بالا را در `.env` بگذارید و این‌ها را هم تنظیم کنید (نمونه برای شبکه داخلی `192.168.95.130`):

```ini
NODE_ENV=production
DB_SYNCHRONIZE=false
FSB_PUBLIC_HOST=192.168.95.130
CORS_ORIGINS=https://192.168.95.130
FSB_PUBLIC_APP_URL=https://192.168.95.130
NEXT_PUBLIC_API_URL=https://192.168.95.130/api
FSB_TRUST_PROXY=1
FSB_SMTP_HOST=...            # SMTP واقعی (یا Mailpit برای Staging)
FSB_SMTP_PORT=587
FSB_EMAIL_FROM=no-reply@your-domain
```
هر سه آدرس باید `https://` باشند و به `localhost` یا `example.com` اشاره نکنند، وگرنه preflight رد می‌کند. ایمیل‌های دعوت و بازیابی رمز بدون SMTP نمی‌روند و Worker اعلان‌ها بالا نمی‌آید.

## ۳. پروکسی TLS
Compose برنامه را فقط روی `127.0.0.1` باز می‌کند، پس از کامپیوتر دیگر بدون پروکسی دیده نمی‌شود.
```bash
docker compose -p fsb-proxy --env-file .env -f ops/caddy/compose.caddy.yaml up -d
```
پورت‌های ۸۰ و ۴۴۳ سرور باید آزاد باشند. برای دامنه واقعی `ops/caddy/Caddyfile.lan` را طبق توضیح داخلش عوض کنید.

## ۴. اعتماد به گواهی (فقط شبکه داخلی)
```bash
docker cp "$(docker ps -qf name=fsb-proxy-caddy)":/data/caddy/pki/authorities/local/root.crt ./fsb-root.crt
```
این فایل را روی کامپیوترهای کاربران در بخش گواهی‌های مورد اعتماد (Trusted Root) وارد کنید. بدون این کار مرورگر هشدار می‌دهد.

## ۵. استقرار
```bash
AGE_RECIPIENT=age1...کلید-عمومی-شما bash scripts/ops/deploy.sh
```
مراحل: preflight ← ساخت image ← بالا آوردن دیتابیس ← **بکاپ تأییدشده قبل از migration** ← migration ← api و web ← Workerها ← انتظار تا سالم شدن ← smoke test ← پایش. در استقرار اول (دیتابیس خالی) بکاپ لازم نیست و یک فایل نشانه ساخته می‌شود.

چهار migration این نسخه (`20261125_001/002/003` و `20261128_001`) فقط **جدول و تابع اضافه** می‌کنند و چیزی را تغییر یا حذف نمی‌کنند.

## ۶. اولین مدیر
```bash
curl -sk -X POST https://192.168.95.130/api/auth/bootstrap \
  -H "x-bootstrap-token: $(grep ^BOOTSTRAP_TOKEN= .env | cut -d= -f2-)" -H 'Content-Type: application/json' \
  -d '{"firstName":"نام","lastName":"خانوادگی","email":"admin@your-domain","username":"admin","password":"یک-رمز-بلند-و-یکتا"}'
```
بعد در مرورگر `https://192.168.95.130/login` وارد شوید و از `/platform-tenants` اولین مشتری و مدیر او را بسازید. بعد از ساخته شدن اولین کاربر، bootstrap خودبه‌خود بسته می‌شود. مدیر پلتفرم عضو هیچ مشتری نیست و بازیابی رمز با ایمیل برای او کار نمی‌کند؛ رمزش را امن نگه دارید.

## ۷. بررسی
```bash
docker compose -p fsb ps                    # همه Up و healthy
curl -sk https://192.168.95.130/api/health/ready
bash scripts/ops/monitor.sh
```
در مرورگر: `/login`، `/account/security`، `/users`، `/form-public-links`، و یک فرم عمومی `/f/<token>` را امتحان کنید. تا امتحان جریان ورود و تمدید توکن در مرورگر، `JWT_EXPIRES_IN` را از `8h` کمتر نکنید.

## ۸. بکاپ و پایش خودکار
```bash
sudo bash scripts/ops/install-timers.sh     # بار اول /etc/fsb/ops.env می‌سازد
sudo nano /etc/fsb/ops.env                  # AGE_RECIPIENT، FSB_BACKUP_DIR، FSB_ALERT_WEBHOOK_URL
sudo bash scripts/ops/install-timers.sh     # بار دوم فعال می‌کند
```
یک بار Restore را روی Staging امتحان کنید (`scripts/ops/restore-staging.sh`)؛ بکاپی که هرگز Restore نشده، تضمین نیست.

## اگر چیزی خراب شد
- آخرین استقرار در `.deploy/last-deploy` ثبت می‌شود (commit، branch، فایل بکاپ).
- **خطای قبل از مرحله ۵ (migration):** هیچ داده‌ای تغییر نکرده؛ مشکل را رفع و دوباره اجرا کنید.
- **خطای migration:** هر migration در یک تراکنش است و برگشت می‌خورد؛ بکاپ قبل از آن در پیام خطا آمده است.
- **برنامه بالا نیامد بعد از migration:** چون migrationها فقط جدول اضافه می‌کنند، برگرداندن **کد** کافی است: `git checkout <commit-قبلی> && bash scripts/ops/deploy.sh --yes`. نیازی به Restore دیتابیس نیست.
- **Restore دیتابیس** فقط وقتی داده خراب شده باشد؛ مراحلش در `DEPLOYMENT_RUNBOOK.md`.
- لاگ‌ها: `docker compose -p fsb logs --tail=200 api` (یا `notification-worker`، …).

## چیزهایی که هنوز با اجرای واقعی تأیید نشده‌اند
این اسکریپت و فایل‌های Caddy فقط با Docker ساختگی و بررسی نحو سنجیده شده‌اند؛ اولین اجرای واقعی همین استقرار است. به‌خصوص: ساخت image وب با مسیرهای جدید، اجرای چهار migration جدید روی دیتابیس واقعی، و ستون‌های فرم عمومی (`docs/PHASE6_8_FEATURES.md`).
