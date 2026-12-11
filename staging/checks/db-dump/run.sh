#!/usr/bin/env bash
# Full dump of the TPMS production database, with a check that the dump holds
# every row the database had.
#
#   SUPABASE_DB_URL='postgresql://postgres:PASSWORD@db.<ref>.supabase.co:5432/postgres' \
#     bash staging/checks/db-dump/run.sh /downloads/db-dump
#
# Why this exists: the project is on the Supabase Free plan, and its own Backups
# page says "Free Plan does not include project backups". Until this dump exists
# there is nothing to restore from.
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

# The connection is for reading only. pg_dump already runs inside a read-only
# serializable transaction; this makes the whole session read-only, including
# the count queries, so a write cannot happen even by mistake.
export PGOPTIONS='-c default_transaction_read_only=on'

echo "declaration:"
echo "  source:      $PGUSER@$PGHOST:$PGPORT/$PGDATABASE, schema public only"
echo "  scope:       every table in public - schema and rows. No other schema,"
echo "               no auth schema, no roles, no extensions."
echo "  session:     read-only (default_transaction_read_only=on)."
echo "  destination: $out - this agent's private workspace."
echo "  retention:   kept until the delete guard and the entry stamp are applied"
echo "               and verified, and never longer than 14 days. Never uploaded,"
echo "               never attached to a message, never in the shared Drive folder."
echo "target: $PGUSER@$PGHOST:$PGPORT/$PGDATABASE"

tables=$(psql -At -c "select tablename from pg_tables where schemaname='public' order by 1")
if [ -z "$tables" ]; then
  echo "FAIL: the database returned no tables in schema public; refusing to write an empty dump" >&2
  exit 1
fi
echo "tables in public: $(printf '%s\n' "$tables" | wc -l)"

stamp=$(date +%Y%m%d-%H%M%S)
dump="$out/tpms-public-$stamp.sql"

echo "dumping..."
pg_dump --schema=public --no-owner --no-privileges --format=plain --file="$dump"
size=$(wc -c < "$dump")
if [ "$size" -lt 1024 ]; then
  echo "FAIL: the dump is $size bytes, which cannot be the whole schema; not reporting success" >&2
  exit 1
fi

live="$out/live-counts-$stamp.txt"
: > "$live"
while IFS= read -r t; do
  n=$(psql -At -c "select count(*) from public.\"$t\"")
  printf '%s %s\n' "$t" "$n" >> "$live"
done <<< "$tables"

echo "comparing live counts against the dump..."
if ! node "$here/verify-counts.mjs" "$dump" "$live"; then
  echo "FAIL: the dump does not hold what the database holds. Dump kept at $dump" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$dump" | tee "$dump.sha256"
fi

echo
echo "dump:  $dump"
echo "counts: $live"
echo "retention: delete $dump and $live once the delete guard and the entry stamp are"
echo "           applied and verified, and in any case within 14 days of $(date +%Y-%m-%d)."
echo "RESULT: PASS"
