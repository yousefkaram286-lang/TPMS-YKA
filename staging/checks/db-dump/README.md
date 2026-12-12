# Schema-only dump, with a check that it carries the live structure

The TPMS project runs on the Supabase Free plan. Its own Backups page says, in the
dashboard's words, "Free Plan does not include project backups", and offers an upgrade to
Pro for up to 7 days of scheduled backups.

The authorization for this job is **schema only**: tables, columns, constraints, indexes,
triggers, functions and RLS policies of schema `public`. No rows, no factory data, no user
data. The script therefore has no data mode at all - there is nothing in it that could read
a row - and it exists so the Maintenance migration can be compared against the real
structure before anything is applied.

## Run it

```
SUPABASE_DB_URL='postgresql://postgres:PASSWORD@db.ncjdluhagxordnxroofg.supabase.co:5432/postgres' \
  bash staging/checks/db-dump/run.sh /downloads/db-dump
```

The password is the project's database password (Supabase dashboard: Project Settings >
Database > connection string). The script splits the URL into `PGHOST`, `PGPORT`,
`PGUSER`, `PGPASSWORD` and `PGDATABASE`, unsets the URL, and never prints the password or
passes it as a command-line argument. Checked: a run against a bad host prints no part of
the password.

It writes three files into the output directory:

- `tpms-public-schema-<stamp>.sql` - `pg_dump --schema-only` of schema `public`, plain SQL,
  no owner, no privileges.
- `live-schema-counts-<stamp>.txt` - the catalog's own counts per object category.
- `tpms-public-schema-<stamp>.sql.sha256` - the fingerprint of the file that was checked.

## Where the file goes, and how long it is kept

A password in the vault is permission to connect, not permission to take the factory's
data wherever it is convenient. The dump is a copy of production, so it is handled as one.

- **Source and scope**: the TPMS Supabase project, schema `public` only - every table in
  that schema, its definition and its rows. No other schema, no `auth` schema, no roles, no
  extensions.
- **Connection**: read-only. The script exports
  `PGOPTIONS='-c default_transaction_read_only=on'`, so the session itself refuses a write,
  on top of `pg_dump`'s own read-only serializable transaction. It runs on a connection
  string given for this job and nothing else.
- **Destination**: the directory passed on the command line, which is this agent's private
  workspace (`/downloads/db-dump`). Not the shared `04-active-development` Drive folder -
  that folder is for review material, not for a copy of his factory data. The dump is never
  uploaded there, never attached to a message, and never sent to anyone.
- **Retention**: kept until the delete guard and the entry stamp are applied and verified,
  and in any case deleted within 14 days of the dump. The script prints that line at the
  end of every run so the date is on the record.

The declaration is printed at the start of every run, so the scope is stated in the same
output that holds the result rather than only in this file.

## What it proves, and what it does not

`verify-schema.mjs` reads the dump as text and counts what it finds per category -
`CREATE TABLE`, the columns inside those blocks, inline constraints, `ALTER TABLE ... ADD
CONSTRAINT`, `CREATE INDEX`, `CREATE TRIGGER`, `CREATE FUNCTION`, `CREATE POLICY`, `CREATE
SEQUENCE`, `CREATE TYPE` - and compares each with the live catalog counts. It fails, with a
non-zero exit, when a category differs, when the dump contains no schema statements at all,
and when the live count file is empty. It refuses to call a comparison that compared nothing
a pass.

Row counts are gone with the data mode. A schema-only dump cannot prove that rows match, and
this check does not pretend otherwise.

It does **not** prove the dump replays. A restore drill - load the file into a throwaway
Postgres, then compare row counts and a few known values there - is the next step, and it
needs a server to restore into. This machine has the Postgres client tools (`pg_dump`,
`psql`, `pg_restore`) but no `postgres` or `initdb` binary, so the drill has to run
somewhere with a server, or against PGlite.

## The control

Every check here must be able to fail, and that ability has to be shown, not assumed:

```
node staging/checks/db-dump/verify-counts.mjs good.sql good-counts.txt --control
```

`--control` adds one to the first live count before comparing. It must report a mismatch
and exit 1. If it passes, the check is not reading the counts it claims to compare, and
that is a failure of the check itself.

Executed on 12 December 2026 with synthetic files, before the first real run: a matching
pair PASS exit 0; `--control` reported the planted mismatch and exited 1; a wrong column
count exited 1; a dump with no schema statements exited 1; `run.sh` without
`SUPABASE_DB_URL` refused with exit 1. The first version of the verifier counted zero
constraints because pg_dump writes primary keys inline and foreign keys as `ALTER TABLE`;
that was a real defect in the check, found by the control run, and fixed before this text
was written.
