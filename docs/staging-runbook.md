# Staging runbook — TPMS

Target: a Release Candidate that can be tested on a staging database, without
touching production and without paying for a cloud project.

## What was actually possible on the build machine

Measured on 2026-12-10, not assumed:

| Needed | Present | Notes |
| --- | --- | --- |
| Docker | **no** | `docker: command not found`, no `/var/run/docker.sock` |
| Supabase CLI | **no** | not installed, and no root to install it |
| PostgreSQL server | **no** | no `postgres`, no `pg_ctl`, no port 5432 |
| `psql` client | yes | client only, no server to talk to |
| Node + npm | yes | used for the in-process Postgres below |

So `supabase start` (which needs Docker) cannot run here. What runs instead is
**PGlite**, a Postgres compiled to WASM, running in-process under Node. That is a
real Postgres engine for SQL semantics, and it is **not** a Supabase instance.

## Path A — local, in-process Postgres (what actually ran)

```
npm install @electric-sql/pglite          # anywhere outside the repo, e.g. /tmp/stg
PGLITE_PATH=/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js \
  node staging/run-local-pglite.mjs
```

The runner, in one throwaway in-memory database:

1. applies `staging/shims/00_supabase_shims.sql` (auth schema, `auth.users`,
   `auth.uid()`, anon/authenticated/service_role, and the default table grants a
   hosted project gives those roles);
2. applies every file in `staging/migration-order.txt`, failing loudly on the first error;
3. applies `staging/seed/seed.sql` (synthetic Admin + User, 14 days × 2 lines ×
   2 products: 56 production rows, 28 sessions, 28 material records, 28 quality
   tests, 28 releases);
4. runs 17 RLS checks as the API roles, each in a transaction that is rolled back,
   and exits non-zero if any check fails.

Result on 2026-12-10: **17/17 checks passed**, 15 public tables, RLS on all 15.

### What Path A proves

- The seven migrations apply **in the right order** on Postgres semantics, from an
  empty database, with no syntax or dependency error.
- RLS and the profile triggers behave for the three API roles: a User can read but
  cannot insert/update/delete business rows (verified by reading the row back, not
  by the absence of an error — an RLS refusal is silent for UPDATE/DELETE), an
  Admin can do all of it, a User sees only their own profile row and cannot raise
  their own role, `anon` gets nothing.
- The synthetic seed satisfies the schema, so the seed itself is usable evidence
  that the column set is complete.

### What Path A does not prove

- It is **not** staging running. There is no GoTrue (sign-in, JWTs, password
  reset), no PostgREST (the HTTP API the app actually calls), no Storage, no
  Realtime, and not the Supabase extension set or its Postgres version.
- The shim's `auth.uid()` reads `request.jwt.claim.sub`; Supabase's reads the real
  JWT. A policy that passes here can still fail on a hosted project if it depends
  on something the shim fakes.
- No network hop: the app has never talked to this database. Browser → staging
  behaviour (CORS, CSP connect-src, latency, real tokens) is unverified.

## Path B — an independent Supabase project (prepared, not run)

See `staging/independent-project/README.md`. Nothing in it has been executed
against a hosted project; no project has been created and nothing has been paid.

## Migration order — the trap

`supabase/migrations/` sorts as:

```
20260830_rbac.sql            <- needs the tables
20260902_base_schema.sql     <- creates them
20260902_downtime_events.sql
...
```

Lexical order is wrong for an empty database. Reproduced locally:

```
OK   shims
FAIL 20260830_rbac.sql -> relation "public.profiles" does not exist
FAIL 20260902_base_schema.sql -> current transaction is aborted ...
... every later file fails the same way
```

The correct order is `staging/migration-order.txt`. The production migration files
are **not renamed** (that would rewrite deployed history). A `supabase db push` on
an empty project must therefore either push them one at a time in that order, or
the order must be encoded in a config the CLI reads. This belongs in Deferred
Migrations and Deployment Requirements.

## Connection guard

`staging/guard.mjs` refuses the production project ref (`ncjdluhagxordnxroofg`,
read from `security/app-config.cjs`), any non-loopback http URL, and any
service-role/secret key, with a non-zero exit.

```
node staging/guard.mjs --selftest          # 8/8: proves it can refuse
node staging/guard.mjs --url https://<staging-ref>.supabase.co
```

Run it before every migration run and before pointing the app at a database.
`staging/run-local-pglite.mjs` also refuses to start if `TPMS_STAGING_URL`,
`SUPABASE_URL`, `SUPABASE_DB_URL` or `DATABASE_URL` is set at all.

## Checks that must pass on staging (repeat of the local checks)

Run these on the hosted project, signed in as each synthetic account, before the
RC is called testable:

1. Admin reads all rows of `productions`; User reads the same set.
2. User insert / update / delete on `productions` changes **zero rows**, and the
   row is unchanged when read back as Admin.
3. Admin insert / update / delete on `productions` succeeds.
4. User `select` on `profiles` returns one row (their own); Admin returns all.
5. User `update profiles set role='Admin'` is refused ("Changing role is not allowed.").
6. `anon` gets nothing from any business table.
7. New auth user → profile row created with role `User` (the trigger).

## Production safety

- No migration has been run against production. No production credential is in the
  repo or in any script here.
- The app's URL still comes from `security/app-config.cjs`; staging is a separate
  build/serve with its own URL and its own publishable key.
- No CSP or RLS rule was weakened to make staging work.
