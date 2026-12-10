# Staging database: plan and runbook (nothing applied yet)

This folder is preparation only. No project has been created, nothing has been
connected, and no migration has been run anywhere. Every step below is executed
by a person, on a staging project that is separate from production, after the
owner approves that step on its own.

## What staging is for

1. Proving the workflows end to end against a real database: record production,
   see it on the Dashboard and in a report, edit it, and watch the guards hold.
2. Measuring the Dashboard and Reports read time at realistic data volumes,
   which the isolated build cannot answer.
3. Checking that RLS actually stops a User where the interface stops it too.

Staging is never production: no production connection string, no production
backup, no copy of production rows.

## Order of work

| Step | What | File |
|---|---|---|
| 1 | Create a Supabase project named `tpms-staging`, free plan, region closest to the factory | this file |
| 2 | Apply the migrations in the order in `migrations-order.md`, from an empty database | `migrations-order.md` |
| 3 | Apply the RLS policies and confirm every table has RLS enabled | `migrations-order.md` (step 4) |
| 4 | Create the two test users (one Admin, one User) | `test-users.md` |
| 5 | Load the synthetic seed | `seed-synthetic.sql` |
| 6 | Load the performance datasets, smallest first | `perf-datasets.md` |
| 7 | Run the end-to-end scenarios and record pass/fail per scenario | `e2e-scenarios.md` |
| 8 | Record the timings and hand the numbers back | `perf-datasets.md` |

## Commands, once a staging project exists

    # 1. Point the CLI at staging only, never production.
    supabase link --project-ref <staging-ref>

    # 2. Push every migration in order. `--dry-run` prints the list first.
    supabase db push --dry-run
    supabase db push

    # 3. Seed after the schema exists.
    psql "$STAGING_DB_URL" -f docs/staging/seed-synthetic.sql

    # 4. Confirm RLS is on everywhere and no table was missed.
    psql "$STAGING_DB_URL" -f docs/staging/check-rls.sql

## Guardrails

- The connection string lives in the environment as `STAGING_DB_URL`, never in a
  committed file.
- `npm run verify:rls` must pass before any data is loaded: it reads the same
  matrix the app uses.
- A migration that fails stops the run. Do not hand-edit a staging table to get
  past it: the point of the run is to prove the migration order works.
- Nothing in this folder is a production change, and nothing here has been run.
