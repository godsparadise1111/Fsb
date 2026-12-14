#!/usr/bin/env bash
# Installs the F-S backup, retention and monitor timers.  Usage: sudo bash scripts/ops/install-timers.sh [app-dir]
# Idempotent. Does not start anything until /etc/fsb/ops.env exists. Never touches the application containers.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)." >&2; exit 1; }
app_dir="$(cd "${1:-$(dirname "$0")/../..}" && pwd)"
[[ -f "$app_dir/compose.production.yaml" ]] || { echo "ERROR: $app_dir does not look like an F-S checkout." >&2; exit 1; }
command -v systemctl >/dev/null || { echo "ERROR: systemd is required." >&2; exit 1; }

install -d -m 700 /etc/fsb
if [[ ! -f /etc/fsb/ops.env ]]; then
  install -m 600 "$app_dir/ops/systemd/ops.env.example" /etc/fsb/ops.env
  sed -i "s#^FSB_APP_DIR=.*#FSB_APP_DIR=$app_dir#" /etc/fsb/ops.env
  echo "Created /etc/fsb/ops.env from the example. EDIT IT (AGE_RECIPIENT, backup directory, alert target), then re-run this script."
  exit 0
fi
grep -q 'age1replace_with_your_public_key' /etc/fsb/ops.env && { echo "ERROR: set a real AGE_RECIPIENT in /etc/fsb/ops.env first." >&2; exit 1; }
chmod 600 /etc/fsb/ops.env

for unit in fsb-backup fsb-backup-retention fsb-monitor; do
  for kind in service timer; do
    sed "s#@APP_DIR@#$app_dir#g" "$app_dir/ops/systemd/$unit.$kind" > "/etc/systemd/system/$unit.$kind"
  done
done
systemctl daemon-reload
systemctl enable --now fsb-backup.timer fsb-backup-retention.timer fsb-monitor.timer
systemctl list-timers 'fsb-*' --no-pager
echo "Installed. Run one backup now with: systemctl start fsb-backup.service && journalctl -u fsb-backup.service -n 20"
