# Sourced by the integration-test scripts. Starts a throwaway local Postgres shaped
# like a new Supabase project: a non-superuser owner standing in for `postgres`,
# the anon, authenticated and service_role roles, and Supabase's default grants.
#
# Sets ROOT, PSQL (an array: run migrations with "${PSQL[@]}" -U supa_postgres -d app),
# and the QUEUE_TEST_* URLs. Stops the cluster when the calling script exits.
#
# Needs PostgreSQL 16+ binaries on PATH (Homebrew: brew install postgresql@16).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATA="${TMPDIR:-/tmp}/competeiq-queue-test"
# Unix socket paths are limited to ~103 bytes, and macOS's TMPDIR is too long.
SOCK=/tmp/competeiq-pg
PORT=54329

export LC_ALL=C
export PGOPTIONS="-c client_min_messages=warning"

pg_ctl -D "$DATA" stop -m fast >/dev/null 2>&1 || true
rm -rf "$DATA"
mkdir -p "$SOCK"
initdb -D "$DATA" -U super --auth=trust --locale=C --encoding=UTF8 >/dev/null
pg_ctl -D "$DATA" -o "-p $PORT -k $SOCK -c listen_addresses=''" -l "$DATA.log" start >/dev/null
trap 'pg_ctl -D "$DATA" stop -m fast >/dev/null 2>&1 || true' EXIT

for _ in $(seq 1 40); do
  pg_isready -h "$SOCK" -p "$PORT" >/dev/null 2>&1 && break
  sleep 0.25
done

PSQL=(psql -h "$SOCK" -p "$PORT" -X -q -v ON_ERROR_STOP=1)

"${PSQL[@]}" -U super -d postgres <<'SQL'
create role supa_postgres login createrole createdb bypassrls replication;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create database app owner supa_postgres;
SQL

"${PSQL[@]}" -U super -d app <<'SQL' 2>/dev/null
create publication supabase_realtime;
alter publication supabase_realtime owner to supa_postgres;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role supa_postgres in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges for role supa_postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role supa_postgres in schema public grant all on functions to anon, authenticated, service_role;
SQL

ENCODED_SOCK="%2Ftmp%2Fcompeteiq-pg"
export QUEUE_TEST_WORKER_URL="postgresql://pipeline_worker@$ENCODED_SOCK:$PORT/app"
export QUEUE_TEST_INTAKE_URL="postgresql://pipeline_intake@$ENCODED_SOCK:$PORT/app"
export QUEUE_TEST_ADMIN_URL="postgresql://super@$ENCODED_SOCK:$PORT/app"
