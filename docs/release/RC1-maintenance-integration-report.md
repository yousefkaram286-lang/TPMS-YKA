# RC1 - maintenance integration, test report

Branch: `tpms-rc1-maintenance-integration`
Head: the commit that adds this file (see `git log -1`), merging
`codex/review-tpms-maintenance-9b81331` (8c78de1) into `tpms-functional-completion` (a3f7089).

## What was merged

- Instinct's work up to a3f7089, including the three commits after a4b9a81 (the deferred
  entry-guard draft and the schema-only dump harness).
- The maintenance delivery 9b81331, applied unmodified on a4b9a81 (558abe9).
- The migration moved out of `supabase/migrations` into `supabase/deferred-migrations`
  (22d70d6), both schema checks retargeted with a negative control (8b8e991), and the
  PGlite check (8c78de1).
- One conflict, in `supabase/deferred-migrations/README.md`, where both sides added a table
  row. Both rows kept.

## Results, executed on the merged head

| Check | Result |
|---|---|
| `npm run test:safe` (inside the network namespace) | 966 of 966 SUCCESS, exit 0 |
| Maintenance specs | 59 of 59 SUCCESS |
| Browser acceptance `test:maintenance:e2e` | 33 of 33 PASS, zero remote requests, no uncaught exceptions, no Angular errors outside the known NG0100 on Production |
| PGlite migration check | 28 of 28 PASS, 0 failed |
| `npm run test:node-specs` | 72 specs, 0 failed |
| `npm run test:release-gate` | 82/82 PASS |
| `npm run verify:csp` | all 46 checks agree |
| `npm run verify:maintenance` | 19/19, SQL not executed |
| `npm run verify:rls` | passed |
| Production build | exit 0, 19 warnings (existing CommonJS/initial-size warnings) |
| Isolated build | exit 0 |
| Network isolation | namespace with loopback only: DNS does not resolve, external HTTPS unreachable, verified by the wrapper before every run |

## Environment differences, recorded not worked around

- Node here is 22.23.5; the delivery asks for Node 24. Nothing was installed to change that.
- The browser harness ran against a static host of the isolated build with the headers copied
  from `angular.json`'s isolated serve configuration, instead of `ng serve` on 4300: ng serve
  spends about 34 seconds compiling and a single command window is 120 seconds.
- Chrome runs as mapped root inside the namespace and needs `--no-sandbox`, supplied through a
  wrapper outside the repository.

## PGlite: what it proved, what it did not

Proved, on the structure extracted from production and synthetic rows only: the migration
applies on the real column types and helpers; anon is refused at the grant level; an inactive
profile sees nothing; a User reads but cannot write; an Admin writes but cannot delete; the
`created_by` stamp cannot be supplied by the client; updates append to the audit history;
invalid input is rejected; an overnight interval is accepted; re-running the migration fails
without half-applying.

Not proved, and not claimed: GoTrue and sign-in, PostgREST and the HTTP path, Supabase's own
RLS enforcement at the API layer, the real pooler, and anything about production data.

## The repair duration behaviour

The BEFORE trigger recomputes `repair_duration_minutes` from `started_at` and `ended_at`, so a
duration sent by a client is corrected rather than refused; the CHECK constraint stays as a
backstop. Established by execution: an insert claiming 45 minutes for a 30-minute interval
stores 30.

## Untouched

The 390-minute basis, shift and overtime rules, efficiency, quality, trolley, pieces-per-press
and material-conversion files are not in the change set, verified against a4b9a81.
