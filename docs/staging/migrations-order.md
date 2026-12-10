# Migration order for a fresh staging database

Applied from an empty database, in this order. The order matters: the base
schema creates the tables, the RBAC migration creates the policies that read
them, and the two 20260902 migrations add columns the application already
expects.

| # | File | What it does | Why it must be here |
|---|---|---|---|
| 1 | `20260902_base_schema.sql` | Creates the business tables (lines, products, machines, shifts, recipes, materials, production, sessions, material records, quality, output releases, notifications, profiles) | Everything else references these tables |
| 2 | `20260830_rbac.sql` | Roles on `profiles`, admin-gated write policies, SELECT policies for the User role | Needs the tables from step 1 |
| 3 | `20260902_line_products.sql` | Line to product mapping table | Reads `lines` and `products` |
| 4 | `20260902_downtime_events.sql` | Granular downtime events on a production session | Reads `production_sessions` |
| 5 | `20260916_production_produced_numeric.sql` | `produced` becomes numeric so a fractional press count is stored exactly | Changes a column the earlier migrations created |
| 6 | `20260929_production_trolley_input.sql` | Trolley count and the presses-per-trolley snapshot | Adds columns to `production` |
| 7 | `20261210_material_records_total_cost_nullable.sql` | `total_cost` may be NULL, so an unpriced record is stored as unknown and not as zero | **Prepared, not applied.** Apply it on staging as step 7 to prove it runs, and leave production to its own approval |

## After the migrations

1. Confirm every table has RLS enabled:

       select relname, relrowsecurity from pg_class
       where relkind = 'r' and relnamespace = 'public'::regnamespace
       order by relname;

   Every business table must read `t` in `relrowsecurity`.

2. Confirm no write policy is missing its admin check:

       select tablename, policyname, cmd, qual, with_check
       from pg_policies where schemaname = 'public' order by tablename, cmd;

   Every `INSERT`, `UPDATE`, `DELETE` policy must be admin-gated.

3. Run the app's own checker against staging once the app is pointed at it:
   `npm run verify:rls`.

## Known gap, stated plainly

The repository holds the policies for the tables the application reads and
writes today. If staging shows a table without RLS, or a policy that lets a User
write, stop and report it: it is a real finding about this branch, not a staging
setup problem.
