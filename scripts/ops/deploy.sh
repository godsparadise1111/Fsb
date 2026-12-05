#!/usr/bin/env bash
# One-command guarded deployment of F-S (Docker Compose, single host).
#
#   bash scripts/ops/deploy.sh            # deploy the code that is checked out right now
#   bash scripts/ops/deploy.sh --yes      # same, without the confirmation prompt
#
# Order: preflight -> build images -> start db -> verified pre-migration backup -> migrations (ledger/checksum runner)
#        -> api/web -> workers -> wait until everything is healthy -> smoke test -> monitor.
# It stops at the FIRST failure. Nothing is deleted. Existing data is backed up before any migration touches it.
#
# Environment: ENV_FILE (.env)  COMPOSE_PROJECT_NAME (fsb)  AGE_RECIPIENT (required when the database already has data)
#              FSB_BACKUP_DIR (backups)  FSB_DEPLOY_WAIT_SECONDS (240)
set -euo pipefail

cd "$(cd "$(dirname "$0")/../.." && pwd)"
env_file="${ENV_FILE:-.env}"
project="${COMPOSE_PROJECT_NAME:-fsb}"
backup_dir="${FSB_BACKUP_DIR:-backups}"
wait_seconds="${FSB_DEPLOY_WAIT_SECONDS:-240}"
assume_yes=false
[[ "${1:-}" == "--yes" ]] && assume_yes=true

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; printf 'Nothing was deleted. See docs/DEPLOY_NOW.md ("اگر چیزی خراب شد") for the way back.\n' >&2; exit 1; }

[[ -f "$env_file" ]] || die "$env_file is missing. Copy .env.example and fill it in (docs/DEPLOY_NOW.md, step 2)."
command -v docker >/dev/null 2>&1 || die "Docker is not installed."
docker compose version >/dev/null 2>&1 || die "Docker Compose plugin is not installed."

files=(-f compose.production.yaml)
data_dir="$(grep -E '^FSB_DATA_DIR=' "$env_file" | tail -1 | cut -d= -f2- | tr -d '"' || true)"
if [[ -n "$data_dir" ]]; then files+=(-f compose.datadisk.yaml); fi
compose=(docker compose -p "$project" --env-file "$env_file" "${files[@]}")

commit="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
dirty="$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
say "Deploying $branch @ $commit (project: $project, data on ${data_dir:-docker volumes})"
[[ "$dirty" == "0" ]] || echo "WARNING: $dirty uncommitted change(s) in this checkout; the deployment will include them."
if [[ "$assume_yes" != true ]]; then
  read -r -p "Continue? [y/N] " answer
  [[ "$answer" =~ ^[yY]$ ]] || die "Cancelled."
fi

say "1/8 Preflight (secrets, ports, workers)"
sh scripts/ops/preflight.sh || die "Preflight failed. Fix the message above and run again."

say "2/8 Build images"
"${compose[@]}" build || die "Image build failed."

say "3/8 Start the database"
"${compose[@]}" up -d db || die "Could not start the database."
wait_for() { # service
  local service="$1" deadline=$((SECONDS + wait_seconds)) id state
  while (( SECONDS < deadline )); do
    id="$("${compose[@]}" ps -q "$service" 2>/dev/null | head -1)"
    if [[ -n "$id" ]]; then
      state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo unknown)"
      [[ "$state" == "healthy" || "$state" == "running" && -z "$(docker inspect -f '{{if .State.Health}}x{{end}}' "$id")" ]] && return 0
    fi
    sleep 3
  done
  return 1
}
wait_for db || die "The database did not become healthy within ${wait_seconds}s."

say "4/8 Pre-migration backup"
mkdir -p "$backup_dir"
has_data="$("${compose[@]}" exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atqc "SELECT (to_regclass('"'"'public.users'"'"') IS NOT NULL)::int"' 2>/dev/null | tr -d '[:space:]' || true)"
if [[ "$has_data" == "1" ]]; then
  [[ -n "${AGE_RECIPIENT:-}" ]] || die "The database already has data. Set AGE_RECIPIENT (your age PUBLIC key) so it can be backed up before migrating."
  ENV_FILE="$env_file" COMPOSE_PROJECT_NAME="$project" FSB_BACKUP_DIR="$backup_dir" AGE_RECIPIENT="$AGE_RECIPIENT" \
    bash scripts/ops/backup-scheduled.sh || die "The backup failed; migrations were NOT run."
  backup_file="$(ls -1t "$backup_dir"/fsb-*.tar.gz.age | head -1)"
else
  echo "Empty database (first deployment): nothing to back up. Writing a marker so the migration runner's safety check is satisfied."
  backup_file="$backup_dir/pre-migration-empty-$(date -u +%Y%m%dT%H%M%SZ).marker"
  printf 'empty database before first migration\n' > "$backup_file"
  (cd "$backup_dir" && sha256sum "$(basename "$backup_file")" > "$(basename "$backup_file").sha256")
fi
echo "Pre-migration backup: $backup_file"

say "5/8 Migrations (guarded, checksummed, one transaction each)"
# The backup may live outside the repository (for example on the data disk), so it is mounted on its own.
backup_abs="$(cd "$(dirname "$backup_file")" && pwd)/$(basename "$backup_file")"
backup_name="$(basename "$backup_abs")"
# Runs the repository's own migration runner next to the database, using the service's credentials from the container environment.
"${compose[@]}" run --rm --no-deps -T --entrypoint sh -v "$PWD":/workspace:ro -v "$(dirname "$backup_abs")":/backup:ro db -c '
  set -eu
  cd /workspace
  export PGHOST=db PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE="$POSTGRES_DB"
  DATABASE_URL="postgresql://" FSB_MIGRATION_BACKUP_FILE="/backup/'"$backup_name"'" sh scripts/ops/migrate.sh
' || die "A migration failed (its transaction was rolled back). The backup is at $backup_file."

say "6/8 Start api and web"
"${compose[@]}" up -d api web || die "Could not start api/web."
wait_for api || die "The API did not become healthy within ${wait_seconds}s. Check: docker compose -p $project logs --tail=200 api"

say "7/8 Start the workers"
"${compose[@]}" up -d report-worker notification-worker workflow-automation-worker workflow-recovery-worker || die "Could not start the workers."
bad=""
for service in web report-worker notification-worker workflow-automation-worker workflow-recovery-worker; do
  wait_for "$service" || bad="$bad $service"
done
[[ -z "$bad" ]] || die "Not healthy after ${wait_seconds}s:$bad. The notification worker needs SMTP + FSB_OUTBOX_ENCRYPTION_KEY. Logs: docker compose -p $project logs --tail=100 <service>"

say "8/8 Smoke test and monitor"
sh scripts/ops/deploy-smoke.sh || die "The smoke test failed."
FSB_COMPOSE_PROJECT="$project" FSB_BACKUP_DIR="$backup_dir" bash scripts/ops/monitor.sh || true

mkdir -p .deploy
printf 'commit=%s\nbranch=%s\nbackup=%s\nat=%s\n' "$commit" "$branch" "$backup_file" "$(date -u +%FT%TZ)" > .deploy/last-deploy
say "Done: $branch @ $commit is running. Backup taken before migrating: $backup_file"
echo "Next: docs/DEPLOY_NOW.md step 6 (first administrator) and step 8 (backup/monitor timers)."
