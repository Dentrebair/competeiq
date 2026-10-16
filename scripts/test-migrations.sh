#!/usr/bin/env bash
#
# Applies every numbered migration in supabase/ to a throwaway Postgres, in order,
# twice, and fails on any SQL error or any verification check that reports false.
#
# CLAUDE.md says every file is additive and idempotent. This is what checks it:
# the second pass is the idempotency test, and the verification selects that
# several files end with are asserted rather than eyeballed in the SQL editor.
# Usage: npm run test:migrations
set -euo pipefail

source "$(dirname "$0")/lib/pg-sandbox.sh"

FILES=$(cd "$ROOT/supabase" && ls | grep -E '^[0-9]{2}-.*\.sql$' | sort)
FAILED=0

for pass in 1 2; do
  echo "== pass $pass"
  for file in $FILES; do
    if ! OUT=$("${PSQL[@]}" -U supa_postgres -d app -At -F'|' -f "$ROOT/supabase/$file" 2>&1); then
      echo "FAIL  $file (pass $pass): SQL error"
      echo "$OUT" | tail -5 | sed 's/^/        /'
      FAILED=1
      continue
    fi
    # Verification selects print "check name|t" or "check name|f".
    BAD=$(echo "$OUT" | grep -E '\|f$' || true)
    if [ -n "$BAD" ]; then
      echo "FAIL  $file (pass $pass): a check reported false"
      echo "$BAD" | sed 's/^/        /'
      FAILED=1
    else
      echo "ok    $file"
    fi
  done
done

exit $FAILED
