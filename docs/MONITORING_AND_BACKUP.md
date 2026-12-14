# پایش و بکاپ زمان‌بندی‌شده (فاز ۳ و ۱۲)

## چه چیزهایی اضافه شد
| فایل | کار |
|---|---|
| `scripts/ops/backup-scheduled.sh` | بکاپ رمزنگاری‌شده **بدون توقف سرویس**: `pg_dump` با snapshot سازگار، آرشیو پیوست‌ها، بررسی خوانا بودن dump (`pg_restore --list`) قبل از رمزنگاری، ثبت `.last-success` |
| `scripts/ops/backup-retention.sh` | نگهداری ۷ روز، ۴ هفته، ۶ ماه؛ دو نسخه تازه‌تر هرگز حذف نمی‌شوند؛ پیش‌فرض dry-run |
| `scripts/ops/monitor.sh` | پایش دیسک، کانتینرها، آمادگی API، تازگی بکاپ، حافظه و بار؛ هشدار فقط هنگام **تغییر وضعیت** و یادآوری هر ۶ ساعت |
| `ops/systemd/*` + `scripts/ops/install-timers.sh` | تایمرهای systemd: بکاپ ساعت ۰۲:۳۰، نگهداری ۰۳:۴۰، پایش هر ۲ دقیقه |

## نصب
```bash
sudo bash scripts/ops/install-timers.sh          # بار اول /etc/fsb/ops.env را می‌سازد
sudo nano /etc/fsb/ops.env                       # AGE_RECIPIENT، مسیر بکاپ، مقصد هشدار
sudo bash scripts/ops/install-timers.sh          # بار دوم تایمرها را فعال می‌کند
sudo systemctl start fsb-backup.service && journalctl -u fsb-backup.service -n 20
```
کلید خصوصی `age` را **خارج از سرور** نگه دارید؛ روی سرور فقط کلید عمومی است.

## هشدارها
`FSB_ALERT_WEBHOOK_URL` (JSON با کلید `text`؛ Slack/Mattermost/Teams) و/یا `FSB_ALERT_EMAIL` (نیاز به `mail`). همه هشدارها همیشه در journal هم ثبت می‌شوند: `journalctl -t fsb-monitor`.

آستانه‌ها: دیسک ۸۰٪ هشدار و ۹۰٪ بحرانی؛ بکاپ قدیمی‌تر از ۲۶ ساعت بحرانی؛ حافظه آزاد کمتر از ۱۰٪ هشدار و ۵٪ بحرانی؛ بار ۱ دقیقه‌ای بیش از دو برابر تعداد CPU هشدار.

## محدودیت‌ها
- بکاپ آنلاین دو بخش را در یک لحظه ثابت نمی‌گیرد. قبل از ارتقا یا مهاجرت بزرگ از `backup-staging.sh` (با توقف سرویس‌ها) استفاده کنید.
- پایش روی همان سرور اجرا می‌شود؛ اگر کل سرور خاموش شود هشداری نمی‌فرستد. برای آن یک پایش بیرونی (ping به `/api/health/ready` از جای دیگر) لازم است.
- بکاپ روی همان دیسک سرور تا وقتی کپی بیرونی نشود، در برابر خرابی دیسک محافظت نمی‌کند.
- آزمایش دوره‌ای Restore هنوز دستی است (`scripts/ops/restore-staging.sh`).
