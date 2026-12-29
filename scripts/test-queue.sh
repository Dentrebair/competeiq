#!/usr/bin/env bash
#
# Queue integration tests against a throwaway local Postgres (see
# scripts/lib/pg-sandbox.sh), after every supabase/ migration, exactly as they run in
# the SQL editor. Needs Node 22. Usage: npm run test:queue [-- one/test/file]
set -euo pipefail

source "$(dirname "$0")/lib/pg-sandbox.sh"

# Every numbered migration, in order: the worker's own SQL runs against the real
# schema, grants and row-level security, not a subset of them.
for file in $(cd "$ROOT/supabase" && ls | grep -E '^[0-9]{2}-.*\.sql$' | sort); do
  "${PSQL[@]}" -U supa_postgres -d app -f "$ROOT/supabase/$file" >/dev/null
done

cd "$ROOT"
# One file at a time: these tests share one database and clear its tables.
npx vitest run "${@:-test/queue}" --no-file-parallelism
