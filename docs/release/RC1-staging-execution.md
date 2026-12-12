# RC1 staging: what was executed

Date: 2026-12-12. Branch of the database work: 6555e4b (the approved RC head).
Staging project: TPMS-Staging, ref `ugcbygophwfhdhvcfmhi`, eu-west-1, Free plan.
Production (`ncjdluhagxordnxroofg`) was not modified.

## Database

1. `staging/bootstrap.mjs --db-url <staging pooler> --confirmed yes`
   Result: `tables 15/15  policies 35/35  rls gaps 0  history 7/7`.
2. `staging/checks` style conflict scans (`supabase/deferred-migrations/20261212_conflict_scans.sql`):
   14 orphan references, all 0. The final duplicate-submission scan fails because it
   selects `output_releases.idempotency_key`, a column the relationship migration
   creates; it is stale against a database that has not run that file yet.
3. `20261212_relationship_constraints.sql`: 22 foreign keys, 18 of them NOT VALID on
   arrival, all 22 validated afterwards. Counts unchanged.
4. `20261212_indexes.sql`: 35 indexes.
5. `20261211122855_maintenance_records.sql`: tables 16, policies 38, RLS gaps 0.
6. `20261213_entry_guard_and_stamp.sql` was **not** applied, on the owner's instruction.
7. `staging/grants/production-grants.sql`: the grant layer the migrations do not build.
   Without it every application query fails with 42501 on a new project.

## Accounts and data

`staging/seed/seed.sql` plus `staging/seed/seed-pilot.sql` (fixed seed
`pilot-2026-12-12`): 2 lines, 1 shift, 2 products, 4 materials, 3 unit costs,
1 recipe, 1 machine, 28 sessions, 56 production records, 28 material records,
28 quality tests, 28 output releases, 28 maintenance faults (12 completed, 6 of
them overnight, 12 with spare parts), 3 profiles (2 active, 1 inactive).
Three GoTrue accounts: staging-admin, staging-user, staging-inactive. Passwords
only in the vault.

## Backup and restore

Manual dump (the Free plan has no scheduled backups): 18 CSV files plus a sha256
manifest. Restored into a scratch database in the same project from the
migrations plus those files; every one of the 16 tables matched on row count and
on a content hash of the whole table. The scratch database was dropped.

## Verification

14 checks against the live project: three sign-ins, a wrong password refused,
anon refused, admin and user read, inactive reads nothing, admin inserts
maintenance, user insert refused by policy, nobody deletes a maintenance row.

Known defects found by running this:
- the psql driver in `staging/bootstrap.mjs` returned `{line}` rows while callers
  read `row.n`, so it refused a real Supabase project as "no auth schema";
- `staging/guard.mjs` reads the production ref from `security/app-config.cjs`, so
  on a branch that points the app at staging the guard treats staging as production;
- the application lets an inactive profile sign in and only then fails on every
  data load.
