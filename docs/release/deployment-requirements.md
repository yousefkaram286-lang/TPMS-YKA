# Deployment requirements — TPMS

Read this before deploying anything. The first two items are hard rules; each one
is a failure I reproduced, not a theory.

## 1. Migration order: apply in dependency order, never in filename order

`supabase/migrations/` sorts as:

```
20260830_rbac.sql            <- needs public.profiles and the other tables to exist
20260902_base_schema.sql     <- creates them
20260902_downtime_events.sql
20260902_line_products.sql
20260916_production_produced_numeric.sql
20260929_production_trolley_input.sql
20261210_material_records_total_cost_nullable.sql
```

Applied in filename order to an empty project, the first file fails:

```
relation "public.profiles" does not exist
```

and every later file then fails with `current transaction is aborted`. Reproduced
locally on 2026-12-10.

**Rule:** apply in the order in `staging/migration-order.txt`. Use
`node staging/bootstrap.mjs` (see `docs/staging-runbook.md`), which enforces it, or
push the files one at a time in that order. Do not rename the migration files:
their names are history.

## 2. Migration history: three files share one timestamp

`supabase_migrations.schema_migrations` is keyed on the timestamp prefix, and
**three migrations share `20260902`** (`base_schema`, `line_products`,
`downtime_events`). Anything that records history by prefix alone will treat two of
them as already applied.

**Rule:** build a new database with `staging/bootstrap.mjs`, which records a shared
timestamp as `<timestamp>_<name>` and warns. A database built that way must not
afterwards be driven by `supabase db push` (the CLI compares bare timestamps). If
the project must use the CLI, the three files need distinct timestamps in a
deliberate, documented migration — not a rename of existing history.

## 3. One migration is not transactional

`20261210_material_records_total_cost_nullable.sql` has no `BEGIN`/`COMMIT`, so it
cannot roll back as a unit. Keep that in mind when applying it by hand; the
bootstrap warns about it.

## 4. Staging is a separate project, and the app must be pointed at it deliberately

- The app reads its URL from `security/app-config.cjs` only; the CSP `connect-src`
  is generated from the same file. Pointing the app at staging is a build/serve
  change of that file plus a staging publishable key, never a hand edit of
  `app-config.generated.ts`.
- `staging/guard.mjs` refuses the production project ref, non-loopback http, and
  service-role/secret keys, with a non-zero exit. Run it before every migration run.
- No production database write, migration or secret has been made or stored in this
  work.

## 5. Performance indexes are prepared but not applied

`staging/perf/20261211_dashboard_indexes.sql` sits outside `supabase/migrations` so
nothing applies it automatically. Apply it only with the date-filter change
described in `docs/performance-results.md`.
