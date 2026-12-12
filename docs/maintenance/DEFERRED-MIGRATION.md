# Deferred Maintenance database change

`supabase/deferred-migrations/20261211122855_maintenance_records.sql` is **unapplied**.

It lives in `supabase/deferred-migrations/` on purpose. That folder is excluded from the
app, from `staging/bootstrap.mjs` and from `supabase db push`, so a routine push cannot
create the Maintenance table on production. It is not listed in `staging/migration-order.txt`
and must not be added there.
No schema was executed, including in staging, local Postgres or PGlite.
The existing Supabase project was inspected through metadata and read-only
counts. Its historical Production records and master values were preserved.

The migration adds `public.maintenance_records`, lookup indexes, an invoker
validation and audit trigger, and Maintenance policies. It requires the
existing `lines`, `machines`, `shifts`, `profiles` and
`production_sessions` table contracts and the active-role helpers
`public.tpms_role()` and `public.tpms_is_admin()`. It checks new session
associations using the existing text ID and operating date. Line, shift and
machine foreign keys retain referenced masters. The migration contains no
seed, historical backfill, inventory operation or changes to existing tables.

Access is limited to the existing authenticated roles. Both roles may read.
Only Admin may insert or update. Neither app role may delete records. The
trigger sets the actual authenticated actor and preserves prior audit entries.
The app predicates edits on the expected row version, avoiding silent
overwrites. Direct administrator SQL outside the application is a separate
access boundary.

## Gate for a future, separately authorized database change

1. Verify the exact reviewed source and migration checksum. Confirm the target
   Supabase project, current applied migration history, table and role helper
   definitions, existing constraints, and a tested recovery plan.
2. After explicit authorization, apply the reviewed migration first to a
   separate non-production database with only synthetic records. Run actual
   PostgREST and RLS tests for anon, inactive users, User and Admin, including
   two faults in one session, multiple repairers and parts, version conflicts,
   an overnight interval and retention of an older session reference.
3. Confirm the original tables, RLS, production figures and historical
   faults still match their pre-test state. Verify a repeated migration is
   handled by the migration history and is never improvised as a reset.
4. Plan production rollout only after separate approval. Coordinate schema
   availability before publishing the app that uses it. The UI and reports
   distinguish missing Maintenance setup from an empty result.

Current acceptance covers static schema contracts, application behavior and
synthetic browser flows. Actual PostgreSQL trigger execution, migration order
and real Supabase RLS enforcement remain pending the authorization above.

## Repair duration is computed, not accepted from the client

The BEFORE trigger on `maintenance_records` recomputes `repair_duration_minutes` from
`started_at` and `ended_at` on every insert and update, so the stored duration can never
disagree with the two timestamps. A client that sends a duration of its own has it replaced;
a value that does not match is not rejected, it is corrected. The CHECK constraint of the
same shape stays as a backstop for a row written around the trigger, by a direct SQL path.

This was established by execution, not by reading the file: in the PGlite check
(`staging/checks/maintenance-migration/pglite-check.mjs`) an insert claiming 45 minutes for a
30-minute interval stores 30. Two earlier versions of that check were wrong about it - one
asserted a rejection, one silently did not change the value - and both were corrected before
the result was believed. An interval with no end time has no duration at all, and equal start
and end times produce a real zero.
