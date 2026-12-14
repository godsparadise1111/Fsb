#!/usr/bin/env bash
# F-S host monitor: disk space, container health, API readiness, backup freshness, memory and load.
# Prints one line per check (OK/WARN/CRIT), alerts on STATE CHANGES (and a reminder every 6 h while still failing),
# and exits 0 (all OK), 1 (warning) or 2 (critical) so it also works from cron or a systemd timer.
#
# Alerts: FSB_ALERT_WEBHOOK_URL (JSON {"text": "..."}; Slack/Mattermost/Teams-compatible), FSB_ALERT_EMAIL (needs `mail`),
# and always the system journal (`logger -t fsb-monitor`).
# Settings (defaults): FSB_COMPOSE_PROJECT=fsb  FSB_API_PORT=3001  FSB_DATA_ROOT=/srv/fsb-data  FSB_BACKUP_DIR=backups
#   FSB_DISK_WARN=80  FSB_DISK_CRIT=90  FSB_BACKUP_MAX_AGE_HOURS=26  FSB_MONITOR_STATE=/var/tmp/fsb-monitor.state
#   FSB_MONITOR_NAME=$(hostname)  FSB_MONITORED_SERVICES="db api web report-worker notification-worker workflow-automation-worker workflow-recovery-worker"
set -uo pipefail

app_dir="${FSB_APP_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$app_dir"
project="${FSB_COMPOSE_PROJECT:-fsb}"
api_port="${FSB_API_PORT:-3001}"
data_root="${FSB_DATA_ROOT:-/srv/fsb-data}"
backup_dir="${FSB_BACKUP_DIR:-backups}"
disk_warn="${FSB_DISK_WARN:-80}"; disk_crit="${FSB_DISK_CRIT:-90}"
backup_max_hours="${FSB_BACKUP_MAX_AGE_HOURS:-26}"
state_file="${FSB_MONITOR_STATE:-/var/tmp/fsb-monitor.state}"
name="${FSB_MONITOR_NAME:-$(hostname)}"
services="${FSB_MONITORED_SERVICES:-db api web report-worker notification-worker workflow-automation-worker workflow-recovery-worker}"

declare -A level=() detail=()
record() { level[$1]="$2"; detail[$1]="$3"; }

# ---- disk space ----
check_disk() {
  local label="$1" path="$2" used
  [[ -e "$path" ]] || return 0
  used="$(df -P "$path" 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5}')"
  [[ "$used" =~ ^[0-9]+$ ]] || { record "disk:$label" WARN "cannot read usage of $path"; return; }
  if   [[ $used -ge $disk_crit ]]; then record "disk:$label" CRIT "$path is ${used}% full"
  elif [[ $used -ge $disk_warn ]]; then record "disk:$label" WARN "$path is ${used}% full"
  else record "disk:$label" OK "$path ${used}% used"; fi
}
check_disk root /
check_disk data "$data_root"
check_disk backups "$backup_dir"
if command -v docker >/dev/null 2>&1; then
  docker_root="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)"
  [[ -n "$docker_root" ]] && check_disk docker "$docker_root"
fi

# ---- containers ----
if command -v docker >/dev/null 2>&1; then
  listing="$(docker ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Label "com.docker.compose.service"}}|{{.State}}|{{.Status}}' 2>/dev/null || true)"
  for service in $services; do
    row="$(printf '%s\n' "$listing" | grep -E "^${service}\|" | head -1 || true)"
    if [[ -z "$row" ]]; then record "service:$service" CRIT "container not found"
    elif [[ "$row" != *"|running|"* ]]; then record "service:$service" CRIT "not running (${row#*|})"
    elif [[ "$row" == *"(unhealthy)"* ]]; then record "service:$service" CRIT "running but unhealthy"
    elif [[ "$row" == *"(health: starting)"* ]]; then record "service:$service" WARN "still starting"
    elif [[ "$row" == *"Restarting"* ]]; then record "service:$service" CRIT "restart loop"
    else record "service:$service" OK "running"; fi
  done
else
  record docker WARN "docker CLI not available; container checks skipped"
fi

# ---- API readiness ----
if command -v curl >/dev/null 2>&1; then
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://127.0.0.1:${api_port}/api/health/ready" 2>/dev/null || true)"
  [[ "$code" =~ ^[0-9]{3}$ ]] || code=000
  if [[ "$code" == "200" ]]; then record api-ready OK "HTTP 200"; else record api-ready CRIT "HTTP $code"; fi
fi

# ---- backup freshness ----
marker="$backup_dir/.last-success"
if [[ -f "$marker" ]]; then
  age_hours=$(( ( $(date +%s) - $(cat "$marker" 2>/dev/null || echo 0) ) / 3600 ))
  if [[ $age_hours -gt $backup_max_hours ]]; then record backup-fresh CRIT "last successful backup is ${age_hours} h old (limit ${backup_max_hours} h)"
  else record backup-fresh OK "last successful backup ${age_hours} h ago"; fi
else
  record backup-fresh WARN "no successful scheduled backup recorded in $backup_dir"
fi

# ---- memory and load ----
if [[ -r /proc/meminfo ]]; then
  available_pct="$(awk '/MemTotal/ {t=$2} /MemAvailable/ {a=$2} END {if (t>0) printf "%d", a*100/t}' /proc/meminfo)"
  if   [[ -n "$available_pct" && $available_pct -lt 5  ]]; then record memory CRIT "only ${available_pct}% memory available"
  elif [[ -n "$available_pct" && $available_pct -lt 10 ]]; then record memory WARN "only ${available_pct}% memory available"
  else record memory OK "${available_pct:-?}% available"; fi
fi
if [[ -r /proc/loadavg ]]; then
  load1="$(cut -d' ' -f1 /proc/loadavg)"; cpus="$(nproc 2>/dev/null || echo 1)"
  if awk -v l="$load1" -v c="$cpus" 'BEGIN {exit !(l > c * 2)}'; then record load WARN "1-minute load $load1 on $cpus CPU(s)"; else record load OK "load $load1 on $cpus CPU(s)"; fi
fi

# ---- report, and alert on state change ----
worst=0; alerts=""
mkdir -p "$(dirname "$state_file")" 2>/dev/null || true
declare -A previous=(); declare -A reminded=()
if [[ -f "$state_file" ]]; then
  while IFS='|' read -r key old_level old_time; do previous[$key]="$old_level"; reminded[$key]="${old_time:-0}"; done < "$state_file"
fi
now="$(date +%s)"; new_state=""
for key in $(printf '%s\n' "${!level[@]}" | sort); do
  current="${level[$key]}"; printf '%-5s %s: %s\n' "$current" "$key" "${detail[$key]}"
  [[ "$current" == "CRIT" && $worst -lt 2 ]] && worst=2
  [[ "$current" == "WARN" && $worst -lt 1 ]] && worst=1
  before="${previous[$key]:-OK}"; last_alert="${reminded[$key]:-0}"
  if [[ "$current" != "$before" ]]; then
    if [[ "$current" == "OK" ]]; then alerts+="RECOVERED $key: ${detail[$key]}"$'\n'; else alerts+="$current $key: ${detail[$key]}"$'\n'; fi
    last_alert="$now"
  elif [[ "$current" != "OK" && $(( now - last_alert )) -ge 21600 ]]; then
    alerts+="STILL $current $key: ${detail[$key]}"$'\n'; last_alert="$now"
  fi
  new_state+="${key}|${current}|${last_alert}"$'\n'
done
printf '%s' "$new_state" > "$state_file" 2>/dev/null || echo "WARN: cannot write $state_file; alerts may repeat" >&2

if [[ -n "$alerts" ]]; then
  message="[F-S ${name}] ${alerts}"
  logger -t fsb-monitor -p user.warning -- "$message" 2>/dev/null || true
  if [[ -n "${FSB_ALERT_WEBHOOK_URL:-}" ]] && command -v curl >/dev/null 2>&1; then
    payload="$(printf '%s' "$message" | sed 's/\\/\\\\/g; s/"/\\"/g' | awk 'BEGIN{ORS="\\n"} {print}')"
    curl -s -o /dev/null --max-time 10 -X POST -H 'Content-Type: application/json' --data "{\"text\":\"${payload}\"}" "$FSB_ALERT_WEBHOOK_URL" \
      || echo "WARN: webhook delivery failed" >&2
  fi
  if [[ -n "${FSB_ALERT_EMAIL:-}" ]] && command -v mail >/dev/null 2>&1; then
    printf '%s\n' "$message" | mail -s "F-S alert on ${name}" "$FSB_ALERT_EMAIL" || echo "WARN: e-mail delivery failed" >&2
  fi
fi
exit "$worst"
