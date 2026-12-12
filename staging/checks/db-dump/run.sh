#!/usr/bin/env bash
# SCHEMA-ONLY dump of the TPMS production database, with a check that the dump
# carries the same structure the database has.
#
#   SUPABASE_DB_URL='postgresql://postgres:PASSWORD@db.<ref>.supabase.co:5432/postgres' \
#     bash staging/checks/db-dump/run.sh /downloads/db-dump
#
# What it extracts, and nothing else: tables, columns, constraints, indexes,
# triggers, functions and RLS policies of schema public. No rows. No factory
# data, no user data. The authorization for this job is schema-only, so this
# script has no data mode at all: there is nothing here that could read a row.
#
# Why it exists: the Free plan includes no backups, and the Maintenance
# migration has to be compared against the real structure before anything is
# applied.
#
# The connection string is never printed and never passed as a command-line
# argument: it is split into PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE once, and
# the original variable is unset before pg_dump runs.
set -euo pipefail

out=${1:?usage: SUPABASE_DB_URL=... run.sh OUTDIR}
: "${SUPABASE_DB_URL:?set SUPABASE_DB_URL to the project connection string}"

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
mkdir -p "$out"

read -r PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE < <(python3 - <<'PY'
import os, urllib.parse
u = urllib.parse.urlsplit(os.environ["SUPABASE_DB_URL"])
print(
    u.hostname or "",
    u.port or 5432,
    urllib.parse.unquote(u.username or "postgres"),
    urllib.parse.unquote(u.password or ""),
    (u.path or "/postgres").lstrip("/") or "postgres",
)
PY
)
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
unset SUPABASE_DB_URL

if [ -z "$PGHOST" ] || [ -z "$PGPASSWORD" ]; then
  echo "FAIL: the connection string has no host or no password" >&2
  exit 1
fi

# Read-only session: even a mistake cannot write.
export PGOPTIONS='-c default_transaction_read_only=on'

echo "declaration:"
echo "  source:      $PGUSER@$PGHOST:$PGPORT/$PGDATABASE, schema public only"
echo "  scope:       STRUCTURE ONLY - tables, columns, constraints, indexes,"
echo "               triggers, functions, policies. No rows, no data of any kind."
echo "  session:     read-only (default_transaction_read_only=on)."
echo "  destination: $out - this agent's private workspace."
echo "  retention:   kept until the Maintenance migration is compared and the"
echo "               guard work is done, and never longer than 14 days. Never"
echo "               uploaded, never attached to a message, never in the shared"
echo "               Drive folder."

stamp=$(date +%Y%m%d-%H%M%S)
dump="$out/tpms-public-schema-$stamp.sql"

echo "dumping structure..."
pg_dump --schema-only --schema=public --no-owner --no-privileges --format=plain --file="$dump"

size=$(wc -c < "$dump")
if [ "$size" -lt 512 ]; then
  echo "FAIL: the dump is $size bytes, which cannot be the whole schema" >&2
  exit 1
fi

live="$out/live-schema-counts-$stamp.txt"
psql -At -F ' ' -c "
  select 'tables', count(*) from pg_tables where schemaname='public'
  union all select 'views', count(*) from pg_views where schemaname='public'
  union all select 'columns', count(*) from information_schema.columns where table_schema='public'
  union all select 'indexes', count(*) from pg_indexes where schemaname='public'
  union all select 'constraints', count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public'
  union all select 'triggers', count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal
  union all select 'functions', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  union all select 'policies', count(*) from pg_policies where schemaname='public'
  union all select 'sequences', count(*) from information_schema.sequences where sequence_schema='public'
  union all select 'types', count(*) from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype in ('e','c','d') and t.typname not like '\\_%'
  order by 1" > "$live"

echo "comparing the live catalog against the dump..."
if ! node "$here/verify-schema.mjs" "$dump" "$live"; then
  echo "FAIL: the dump does not carry the live structure. Kept at $dump" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$dump" | tee "$dump.sha256"
fi

echo
echo "dump:  $dump"
echo "counts: $live"
echo "retention: delete $dump and $live once the Maintenance comparison and the guard"
echo "           work are done, and in any case within 14 days of $(date +%Y-%m-%d)."
echo "RESULT: PASS"
