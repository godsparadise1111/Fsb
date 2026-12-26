#!/usr/bin/env bash
set -Eeuo pipefail

# This test creates and drops an isolated schema. It is deliberately restricted
# to the disposable fsb_ci database and cannot run against staging/production.
[[ "${FSB_WORKFLOW_CONCURRENCY_TESTS:-}" == "true" ]] || {
  echo "Set FSB_WORKFLOW_CONCURRENCY_TESTS=true to run the disposable PostgreSQL concurrency test" >&2
  exit 2
}
: "${DATABASE_URL:?Set DATABASE_URL to the disposable fsb_ci database}"
database="${DATABASE_URL%%\?*}"
database="${database##*/}"
[[ "$database" == "fsb_ci" ]] || {
  echo "Refusing workflow concurrency test outside the disposable fsb_ci database" >&2
  exit 2
}
command -v psql >/dev/null

schema="fsb_ci_workflow_concurrency_$$"
tmp="$(mktemp -d)"
cleanup() {
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA IF EXISTS \"$schema\" CASCADE" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE SCHEMA \"$schema\""
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q <<SQL
CREATE TABLE "$schema".tasks (
  id integer PRIMARY KEY,
  status text NOT NULL,
  action_count integer NOT NULL DEFAULT 0
);
CREATE TABLE "$schema".idempotency (
  task_id integer NOT NULL,
  idempotency_key text NOT NULL,
  payload text NOT NULL,
  response text,
  completed_at timestamptz,
  PRIMARY KEY (task_id, idempotency_key)
);
INSERT INTO "$schema".tasks (id, status) VALUES (1, 'OPEN'), (2, 'QUEUED'), (3, 'QUEUED');
SQL

# Two simultaneous identical approvals must serialize on the task row and
# commit one action/idempotency record, just as the service's transaction does.
action_sql="BEGIN;
SELECT id FROM \"$schema\".tasks WHERE id=1 FOR UPDATE;
SELECT pg_sleep(0.5);
INSERT INTO \"$schema\".idempotency (task_id,idempotency_key,payload,response,completed_at)
VALUES (1,'same-request-key','APPROVED','{\"status\":\"COMPLETED\"}',now())
ON CONFLICT (task_id,idempotency_key) DO NOTHING;
UPDATE \"$schema\".tasks
   SET status='COMPLETED', action_count=action_count+1
 WHERE id=1 AND status='OPEN';
COMMIT;"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "$action_sql" >"$tmp/action-a.log" 2>&1 &
pid_a=$!
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "$action_sql" >"$tmp/action-b.log" 2>&1 &
pid_b=$!
wait "$pid_a" || { cat "$tmp/action-a.log" >&2; exit 1; }
wait "$pid_b" || { cat "$tmp/action-b.log" >&2; exit 1; }

read -r task_status action_count <<<"$(psql "$DATABASE_URL" -X -At -F ' ' -v ON_ERROR_STOP=1 -c "SELECT status,action_count FROM \"$schema\".tasks WHERE id=1")"
idempotency_count="$(psql "$DATABASE_URL" -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM \"$schema\".idempotency WHERE task_id=1 AND idempotency_key='same-request-key'")"
[[ "$task_status" == "COMPLETED" && "$action_count" == "1" && "$idempotency_count" == "1" ]] || {
  echo "Concurrent idempotency invariant failed: status=$task_status actions=$action_count claims=$idempotency_count" >&2
  exit 1
}

# Two workers claiming a batch concurrently must skip the row locked by the
# other worker instead of claiming the same task.
claim_sql="BEGIN;
WITH candidate AS (
  SELECT id FROM \"$schema\".tasks
   WHERE status='QUEUED'
   ORDER BY id
   FOR UPDATE SKIP LOCKED
   LIMIT 1
)
UPDATE \"$schema\".tasks task
   SET status='PROCESSING'
  FROM candidate
 WHERE task.id=candidate.id
RETURNING task.id;
SELECT pg_sleep(0.5);
COMMIT;"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "$claim_sql" >"$tmp/claim-a.log" 2>&1 &
pid_a=$!
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "$claim_sql" >"$tmp/claim-b.log" 2>&1 &
pid_b=$!
wait "$pid_a" || { cat "$tmp/claim-a.log" >&2; exit 1; }
wait "$pid_b" || { cat "$tmp/claim-b.log" >&2; exit 1; }

claimed_count="$(psql "$DATABASE_URL" -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM \"$schema\".tasks WHERE status='PROCESSING'")"
distinct_claimed="$(psql "$DATABASE_URL" -X -At -v ON_ERROR_STOP=1 -c "SELECT count(DISTINCT id) FROM \"$schema\".tasks WHERE status='PROCESSING'")"
[[ "$claimed_count" == "2" && "$distinct_claimed" == "2" ]] || {
  echo "Concurrent worker claim invariant failed: claimed=$claimed_count distinct=$distinct_claimed" >&2
  exit 1
}

echo "PostgreSQL workflow concurrency checks passed: one idempotent task action and two distinct SKIP LOCKED worker claims."
