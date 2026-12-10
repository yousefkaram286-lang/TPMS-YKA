# Known issues

1. **Dashboard reads whole tables.** `DashboardService.loadAll()` fetches ten tables
   with `select('*')` and filters by date in memory. At 500,000 production rows the
   productions read alone is about 7 s. Fix designed (push the range into the query),
   not yet implemented. See `docs/performance-results.md`.
2. **No database-level uniqueness.** No unique constraint exists on any business
   key, so duplicate prevention is application-only and untested end to end.
3. **No foreign keys.** `20260902_base_schema.sql` states it deliberately adds none;
   join integrity is enforced in the application. Delete guards therefore cannot rely
   on the database.
4. **Migration order and shared timestamps.** Two separate traps; both documented in
   `docs/release/deployment-requirements.md`.
5. **One non-transactional migration** (`20261210_...total_cost_nullable.sql`).
6. **Minutes print as a raw integer.** Downtime minutes now carry thousands
   separators, but the value itself is still an unformatted integer (1,400 min), not
   hours+minutes. Changing that would change an existing cell, so it was left.
7. **Browser-level permission testing is not possible in the isolated build.** The
   test app has a fixed Admin session; a synthetic User sign-in was deliberately not
   invented. Needs staging.
8. **The in-process Postgres is not Supabase.** No GoTrue, PostgREST, Storage,
   Realtime, extension set, or network path has been exercised.
