#!/usr/bin/env bash
# Online (no downtime) encrypted backup of the F-S database and private files, meant for a systemd timer.
#
# Differences from backup-staging.sh (which demands a full stop for a perfectly quiescent copy):
#  - pg_dump uses a consistent snapshot, so the API and workers keep running;
#  - private files are immutable once written, so a tar taken while the API runs is safe for this data;
#  - the dump is verified readable (pg_restore --list) BEFORE it is encrypted;
#  - success is recorded in <backup dir>/.last-success so monitor.sh can alert on stale backups.
# Use backup-staging.sh instead when you need a guaranteed point-in-time pair of database + files (for example before an upgrade).
#
# Required: AGE_RECIPIENT (public key). Optional: FSB_APP_DIR, ENV_FILE, COMPOSE_FILE, COMPOSE_PROJECT_NAME, FSB_BACKUP_DIR.
set -euo pipefail
umask 077

app_dir="${FSB_APP_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$app_dir"
env_file="${ENV_FILE:-.env}"
compose_file="${COMPOSE_FILE:-compose.production.yaml}"
project="${COMPOSE_PROJECT_NAME:-fsb}"
backup_dir="${FSB_BACKUP_DIR:-backups}"

log() { printf '{"level":"%s","event":"%s","detail":"%s","at":"%s"}\n' "$1" "$2" "${3:-}" "$(date -u +%FT%TZ)"; }
fail() { log error backup_failed "$1"; echo "ERROR: $1" >&2; exit 1; }

[[ -f "$env_file" ]] || fail "$env_file is missing"
[[ -n "${AGE_RECIPIENT:-}" ]] || fail "AGE_RECIPIENT (backup public key) is not set"
for tool in docker age sha256sum flock; do command -v "$tool" >/dev/null 2>&1 || fail "$tool is required on the host"; done

mkdir -p "$backup_dir"
exec 9>"$backup_dir/.lock"
flock -n 9 || { log warn backup_skipped "another backup is still running"; exit 0; }

compose=(docker compose -p "$project" --env-file "$env_file" -f "$compose_file")
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

"${compose[@]}" ps --status running --services 2>/dev/null | grep -qx db || fail "the db service is not running"

"${compose[@]}" exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$tmp/database.dump" || fail "pg_dump failed"
[[ "$(stat -c %s "$tmp/database.dump")" -gt 1024 ]] || fail "database dump is suspiciously small"
"${compose[@]}" exec -T db pg_restore --list < "$tmp/database.dump" > /dev/null || fail "database dump cannot be read back by pg_restore"

if "${compose[@]}" ps --status running --services 2>/dev/null | grep -qx api; then
  "${compose[@]}" exec -T api sh -c 'tar -C "$FSB_FILE_STORAGE_PATH" -czf - .' > "$tmp/private-files.tar.gz" || fail "private files archive failed"
else
  fail "the api service is not running, so private files cannot be archived"
fi
tar -tzf "$tmp/private-files.tar.gz" > /dev/null || fail "private files archive is corrupt"

(
  cd "$tmp"
  sha256sum database.dump private-files.tar.gz > SHA256SUMS
  tar -czf "fsb-$stamp.tar.gz" database.dump private-files.tar.gz SHA256SUMS
)
age -r "$AGE_RECIPIENT" -o "$tmp/fsb-$stamp.tar.gz.age" "$tmp/fsb-$stamp.tar.gz"
rm -f "$tmp/fsb-$stamp.tar.gz" "$tmp/database.dump" "$tmp/private-files.tar.gz"

mv "$tmp/fsb-$stamp.tar.gz.age" "$backup_dir/fsb-$stamp.tar.gz.age"
(cd "$backup_dir" && sha256sum "fsb-$stamp.tar.gz.age" > "fsb-$stamp.tar.gz.age.sha256")
date +%s > "$backup_dir/.last-success"
size="$(stat -c %s "$backup_dir/fsb-$stamp.tar.gz.age")"
log info backup_created "fsb-$stamp.tar.gz.age ($size bytes)"
