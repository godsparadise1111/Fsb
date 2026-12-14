#!/usr/bin/env bash
# Backup retention: keep the newest backup of each of the last N days, M ISO weeks and K months.
# Dry run by default; set FSB_RETENTION_APPLY=YES to delete. The two newest backups are never deleted.
#
#   FSB_BACKUP_DIR (default: backups)   FSB_KEEP_DAILY=7   FSB_KEEP_WEEKLY=4   FSB_KEEP_MONTHLY=6
set -euo pipefail

dir="${FSB_BACKUP_DIR:-backups}"
keep_daily="${FSB_KEEP_DAILY:-7}"; keep_weekly="${FSB_KEEP_WEEKLY:-4}"; keep_monthly="${FSB_KEEP_MONTHLY:-6}"
for value in "$keep_daily" "$keep_weekly" "$keep_monthly"; do
  [[ "$value" =~ ^[0-9]+$ ]] && [[ "$value" -ge 1 ]] || { echo "ERROR: retention counts must be positive integers" >&2; exit 2; }
done
[[ -d "$dir" ]] || { echo "ERROR: backup directory $dir does not exist" >&2; exit 2; }

mapfile -t files < <(cd "$dir" && ls -1 fsb-*.tar.gz.age 2>/dev/null | grep -E '^fsb-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.age$' | sort -r)
[[ ${#files[@]} -gt 0 ]] || { echo "No backups found in $dir; nothing to do."; exit 0; }

declare -A keep=() seen_day=() seen_week=() seen_month=()
days=0; weeks=0; months=0; index=0
for file in "${files[@]}"; do
  stamp="${file#fsb-}"; stamp="${stamp%%.*}"
  day="${stamp:0:8}"; month="${stamp:0:6}"
  week="$(date -u -d "${day:0:4}-${day:4:2}-${day:6:2}" +%G-%V)"
  index=$((index + 1))
  [[ $index -le 2 ]] && keep[$file]="newest"
  if [[ -z "${seen_day[$day]:-}" && $days -lt $keep_daily ]]; then seen_day[$day]=1; days=$((days + 1)); keep[$file]="daily"; fi
  if [[ -z "${seen_week[$week]:-}" && $weeks -lt $keep_weekly ]]; then seen_week[$week]=1; weeks=$((weeks + 1)); keep[$file]="${keep[$file]:+${keep[$file]},}weekly"; fi
  if [[ -z "${seen_month[$month]:-}" && $months -lt $keep_monthly ]]; then seen_month[$month]=1; months=$((months + 1)); keep[$file]="${keep[$file]:+${keep[$file]},}monthly"; fi
done

removed=0
for file in "${files[@]}"; do
  if [[ -n "${keep[$file]:-}" ]]; then
    echo "KEEP   $file (${keep[$file]})"
  else
    echo "DELETE $file"
    if [[ "${FSB_RETENTION_APPLY:-}" == "YES" ]]; then rm -f -- "$dir/$file" "$dir/$file.sha256"; fi
    removed=$((removed + 1))
  fi
done
if [[ "${FSB_RETENTION_APPLY:-}" == "YES" ]]; then echo "Deleted $removed backup(s)."; else echo "Dry run: $removed backup(s) would be deleted. Set FSB_RETENTION_APPLY=YES to apply."; fi
