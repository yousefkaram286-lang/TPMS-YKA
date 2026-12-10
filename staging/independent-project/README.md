# Independent Supabase project — prepared files

Everything needed to stand up staging as its own Supabase project, for the case
where this machine cannot run the Supabase CLI and Docker (it cannot: no docker,
no supabase CLI, no postgres server, no root). Nothing here has been run against
a hosted project. No paid project has been created.

## What to do, in order

1. **Create the project.** Supabase dashboard → New project, free plan is fine.
   Region: the one nearest the factory. Note the project ref.
2. **Point the guard at it and make it pass.**
   `TPMS_STAGING_URL=https://<ref>.supabase.co node staging/guard.mjs`
   It must print OK. It exits non-zero on the production ref
   (`ncjdluhagxordnxroofg`), on http, on a service-role or secret key.
3. **Apply the migrations in the order in `staging/migration-order.txt`.**
   Do **not** run `supabase db push` or paste the folder in filename order: the
   file names sort `20260830_rbac.sql` before `20260902_base_schema.sql`, and rbac
   needs the tables. On an empty project that order fails on
   `relation "public.profiles" does not exist` (reproduced locally, see
   `docs/staging-runbook.md`).
   Either:
   - SQL editor, one file at a time, in that order, or
   - `supabase link --project-ref <ref>` then
     `for f in $(grep -v '^#' staging/migration-order.txt); do supabase db push --include-all --file supabase/migrations/$f; done`
4. **Do NOT run `staging/shims/00_supabase_shims.sql`.** A hosted project already
   has `auth`, `auth.users`, `auth.uid()` and the anon/authenticated/service_role
   roles. The shim exists only for a plain local Postgres.
5. **Seed.** Run `staging/seed/seed.sql` in the SQL editor. It creates two
   synthetic accounts (`staging-admin@example.invalid` role Admin,
   `staging-user@example.invalid` role User) and synthetic rows for every screen.
   Passwords are not in the seed; set them in Authentication → Users, or invite
   those addresses on a mailbox you control. They are `.invalid` on purpose: no
   mail can leave.
6. **Verify RLS on the real project.** Sign in as each synthetic account and run
   the same checks `staging/run-local-pglite.mjs` runs; they are listed in
   `docs/staging-runbook.md` under "Checks that must pass on staging".
7. **Point the app at it.** Serve the app with
   `window.__TPMS_CONFIG__ = { supabasePublishableKey: '<staging publishable key>' }`
   in a `runtime-config.js` next to `index.html`, and build with the staging URL
   (`security/app-config.cjs` is the single source for the URL; do not hand-edit
   the generated file). The CSP connect-src is generated from the same file, so
   the policy follows the URL.

## What this cannot give you

A local in-process Postgres run proves SQL order, RLS and triggers. It does not
prove GoTrue sign-in, PostgREST query behaviour, Storage, the extension set, or
the browser talking to a real Supabase over the network. Those need step 1.
