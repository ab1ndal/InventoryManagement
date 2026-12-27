#!/usr/bin/env bash
# Random bill histories on a throwaway local database; every rule is checked after every step.
#   schema/test_harness/bill_random_walk.sh [histories=100] [first_seed=1]     about a minute
#   KNOWN_BUG=1 schema/test_harness/bill_random_walk.sh                        must fail: shows the rules bite
# A failure prints its seed; the same seed replays the same history. Needs Homebrew postgres.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COUNT="${1:-100}" FIRST="${2:-1}"
export TEST_DB_DIR="${TEST_DB_DIR:-/tmp/bc-walk-db}" TEST_DB_PORT="${TEST_DB_PORT:-54331}"
OUT="$(mktemp -t billwalk)"
trap '"$ROOT/scripts/test-db.sh" down; rm -f "$OUT"' EXIT
"$ROOT/scripts/test-db.sh" up >/dev/null
"$ROOT/schema/test_harness/bill_chain.sh" >/dev/null 2>&1 || { echo "could not load the bill functions" >&2; exit 2; }
seq "$FIRST" $((FIRST + COUNT - 1)) | xargs -P 6 -I{} sh -c "psql -h '$TEST_DB_DIR' -p '$TEST_DB_PORT' -U postgres -q \
  -v seed={} -v steps=150 -v known_bug='${KNOWN_BUG:-0}' -f '$ROOT/schema/test_harness/bill_random_walk.sql' 2>&1 | sed 's/^/seed {}:/'" >"$OUT" || true
passed="$(grep -c 'RESULT ok' "$OUT" || true)"
grep -E 'RESULT|ERROR' "$OUT" | grep -v 'RESULT ok' | cut -c1-600 | head -5 || true
grep ' OP ' "$OUT" | awk '{ n += $NF; if ($(NF-1) == "ok") k += $NF } END { print n " steps, " k " accepted, " n - k " refused" }'
echo "$passed of $COUNT histories kept every rule"
[[ "$passed" == "$COUNT" ]]
