# Independent verification backlog

Written so someone can pick this up cold. Everything here was produced on a machine
with **no docker, no Supabase CLI, no PostgreSQL server and no root**; the local
database work ran on PGlite (Postgres compiled to WASM, in-process under Node).

## How to reproduce what exists

```
git clone <repo> && cd <repo> && npm ci
npm run test:safe                        # 797 specs, the fixed-order gate (~80 s)
npm run test:safe                        # plus two seeded random orders:
sed "s/jasmine: { random: false }/jasmine: { random: true, seed: process.env.JSEED }/" \
  karma.safe.conf.cjs > karma.random.conf.cjs
JSEED=2718  npx ng test --watch=false --karma-config karma.random.conf.cjs
JSEED=31337 npx ng test --watch=false --karma-config karma.random.conf.cjs
rm karma.random.conf.cjs                 # never commit it

npm install @electric-sql/pglite --prefix /tmp/stg     # outside the repo
node staging/run-local-pglite.mjs                       # migrations + seed + 17 RLS checks
PGLITE_PATH=/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js \
  node staging/bootstrap.mjs --driver pglite --confirmed yes --with-shims
node staging/guard.mjs --selftest                       # 8 cases, proves it can refuse
PGLITE_PATH=/tmp/stg/node_modules/@electric-sql/pglite/dist/index.js \
  node staging/perf/bench.mjs 1000,10000,50000,100000,500000
```

Browser exports need the isolated dev server and a headless Chrome with a
debugging port; both must run inside the same shell session:

```
npx ng serve --configuration isolated --port 4300
google-chrome --headless=new --no-sandbox --remote-debugging-port=9242 about:blank
# then drive http://localhost:4300/reports?fixture=volume
```

## What is proven

- The seven migrations apply from empty, in `staging/migration-order.txt` order, and
  the schema and RLS verify afterwards (15 tables, 35 policies, RLS everywhere).
- RLS behaves for the three API roles, including that a User's update/delete touch
  zero rows (verified by reading the row back, not by the absence of an error).
- The synthetic seed satisfies the schema.
- 797/797 specs pass, and pass again under two random orders.
- The reports print dates, numbers and units in the report language, and one English
  Production PDF was value-matched against the app's stored records.
- The Dashboard full-table read costs ~7 s at 500,000 production rows.

## What is NOT proven — verify these first

1. **Supabase itself.** No sign-in, no PostgREST, no Storage, no Realtime, no network
   hop, no real JWT. RLS was proven against synthetic roles and a session setting.
2. **Migration history vs the CLI.** Three migrations share the timestamp
   `20260902`; a database built by `staging/bootstrap.mjs` records them as
   `<timestamp>_<name>`. Check what `supabase db push` does on top of that before
   trusting either tool.
3. **Browser-level permissions.** Not tested; needs staging with two accounts.
4. **Duplicate prevention and delete-blocked.** No database constraint exists; the
   application behaviour was not exercised end to end.
5. **Persistence on a real backend.** The reload test used a synthetic in-memory
   store, so it proves the app's read-back logic, not Supabase persistence.
6. **Performance in a real browser.** All figures are database-side.
7. **Arabic PDFs against stored values.** Exported and inspected visually, not
   value-matched like the English Production one.
8. **Report types other than Production.** Not value-matched.

## Suggested order for the independent pass

1. Stand up the separate Supabase project and run `staging/bootstrap.mjs` against it.
2. Repeat the 17 RLS checks with two real signed-in accounts through PostgREST.
3. Run the browser E2E scenarios in `docs/release/e2e-test-scenarios.md`, including
   the ones marked NOT VERIFIED.
4. Load 100k and 500k synthetic rows into staging and re-measure the Dashboard.
