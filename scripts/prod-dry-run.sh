#!/usr/bin/env bash
# Runs schema SQL files against the live database inside one transaction that
# always rolls back, so a migration plus its test can be tried on real data.
#   scripts/prod-dry-run.sh schema/migration_x.sql schema/test_x.sql
#   scripts/prod-dry-run.sh --local ...   # same, against scripts/test-db.sh
#
# Why the order_ref swap: Postgres sequences ignore ROLLBACK. Test files create
# orders, and each one used to take a real WEB-NNNNNN number from
# online_order_ref_seq, leaving gaps in customer-facing order numbers. Inside the
# transaction the orders.order_ref default is pointed at a temporary sequence
# (WEB-900001 up); the ALTER rolls back with everything else. The ALTER holds a
# lock on orders until the rollback, so real checkouts wait for these seconds.
# Other sequences (customers, bills...) are not swapped; any that moved are
# reported at the end.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL=0
if [[ "${1:-}" == "--local" ]]; then LOCAL=1; shift; fi
[[ $# -gt 0 ]] || { echo "usage: $0 [--local] <file.sql>..." >&2; exit 2; }

run_sql_file() {
  if [[ $LOCAL == 1 ]]; then "$ROOT/scripts/test-db.sh" sql "$1"
  else (cd "$ROOT" && supabase db query --remote --yes -f "$1"); fi
}
# Plain CSV for the snapshot: the default agent JSON carries a random boundary
# id, so two identical snapshots would never compare equal.
snapshot() {
  if [[ $LOCAL == 1 ]]; then
    psql -h "${TEST_DB_DIR:-${TMPDIR:-/tmp}/bc-test-db}" -p "${TEST_DB_PORT:-54329}" -U postgres -At -c "$SEQ_SNAPSHOT"
  else (cd "$ROOT" && supabase db query --remote --read-only --agent=no -o csv "$SEQ_SNAPSHOT" 2>/dev/null); fi
}
SEQ_SNAPSHOT="select schemaname || '.' || sequencename as seq, coalesce(last_value, 0) as last_value
  from pg_sequences where schemaname = 'public' order by 1;"

BODY="$(mktemp -t dryrun).sql"
trap 'rm -f "$BODY"' EXIT
{
  echo "begin;"
  echo "create temp sequence dry_run_order_ref_seq start 900001;"
  echo "alter table public.orders alter column order_ref"
  echo "  set default ('WEB-' || lpad(nextval('pg_temp.dry_run_order_ref_seq')::text, 6, '0'));"
  for f in "$@"; do
    echo "-- ==== $f"
    # psql meta-commands don't run through supabase db query; a file's own
    # top-level begin/rollback becomes a savepoint inside the outer transaction;
    # its commit releases the savepoint so a migration with its own begin/commit
    # stays applied for the test files that follow (the outer rollback still undoes it).
    sed -E -e '/^\\/d' \
      -e 's/^begin;[[:space:]]*$/savepoint dry_run_file;/' \
      -e 's/^rollback;[[:space:]]*$/rollback to savepoint dry_run_file;/' \
      -e 's/^commit;[[:space:]]*$/release savepoint dry_run_file;/' "$f"
  done
  echo "rollback;"
} > "$BODY"

BEFORE="$(snapshot)"
run_sql_file "$BODY"
AFTER="$(snapshot)"
if [[ "$BEFORE" == "$AFTER" ]]; then
  echo "dry run rolled back; no sequence moved"
  exit 0
fi
# Internal row ids (identity/serial) may skip; nobody sees them. Order numbers
# are customer-facing, so a moved online_order_ref_seq is a failure.
echo "dry run rolled back; internal id sequences that moved (harmless gaps):"
diff <(echo "$BEFORE") <(echo "$AFTER") | grep '^>' || true
if diff <(echo "$BEFORE" | grep online_order_ref_seq) <(echo "$AFTER" | grep online_order_ref_seq) >/dev/null; then
  echo "order numbers (online_order_ref_seq) unchanged"
else
  echo "ERROR: online_order_ref_seq moved; a WEB- order number was used up" >&2
  exit 3
fi
