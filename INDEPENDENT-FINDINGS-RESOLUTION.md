# Independent findings - resolution matrix

Branch: `tpms-functional-completion`
Head at the time of writing: `a68993f`

## What this matrix is built from, and what it is not

Two reviews have fed this work:

1. The first independent review, of `392e9a9`, produced findings IV-01 to IV-15. Those
   findings arrived in the conversation as a numbered list, one line each.
2. A second, OpenCode review asked for six of them to be re-checked against the current
   head rather than against `392e9a9`: IV-03, IV-05, IV-09, IV-10, IV-11, IV-12.

**The OpenCode report files are not attached.** `QA-INDEPENDENT-REPORT.md` and
`TEST-EXECUTION-LOG.md` are not in this repository, and no copy of them was supplied.
Every classification below is therefore made from the one-line finding descriptions and
from the code and tests in this repository. Nothing here claims to have read the report
itself. Where the report's own wording would change a classification, that is marked.

Statuses used: **Already fixed**, **Still open**, **Partially fixed**, **Regression**,
**Not reproducible**.

## The six findings, against the current head

| Finding | Status at `a68993f` | Evidence | What is still not proven |
|---|---|---|---|
| **IV-03** - report export / Line and Product filters in the PDF path | **Fixed** (was partially fixed until `f619101`) | `dd67c9b` stopped exporting a different report than the one on screen; `88452f0` gave the five former orphans their own layouts from the object the screen computed; `7f8a16f` rendered all eight types in both languages and checked them against the data; `f619101` carried the Line and Product filters into the export path. Executed: `report-dialog.component.spec.ts` + `reports.component.spec.ts` = 12 of 12 SUCCESS, including a control that no selection exports every row. | The export button has not been clicked in a running browser by this agent; the path is proven at the component level. |
| **IV-05** - dashboard error handling, message and Retry without extra interaction | **Fixed** | `5103711` a superseded load cannot repaint the screen; `59c9518` a failed read shows its error and Retry with no click; `5deeeea` the failure spec waits for the microtask the fix introduced; `abdefb5` tests 401, 403 and a network `TypeError`, asserts the description differs by cause, and that one click of Retry recovers. Executed: `dashboard.component.spec.ts` = 24 of 24 SUCCESS. | The 401/403 paths are driven with a `DashboardLoadError` carrying the status, not by a real HTTP response. |
| **IV-09** - CSP handler policy versus production build artifacts | **Fixed** | `b453f29`. The policy carried `script-src-attr 'unsafe-hashes'` plus a sha256 for Angular's deferred-stylesheet handler; the current build emits no such handler. `npm run csp:hash` reported "no inline event handlers in the build" and `npm run smoke:csp` failed with "the requirement is stale". Directive removed, artifacts regenerated, hand-kept copies updated. Executed against the real build: production build exit 0; `verify:csp` exit 0, all 46 checks agree; `smoke:csp` RESULT: PASS with 0 inline handlers; `test:release-gate` 82/82 PASS. | None known. The check fails in both directions if a handler and the policy disagree. |
| **IV-10** - Arabic date formatting and units | **Partially fixed** | `ab7acc2` LOCALE_ID en-GB day-first; `e06e56d` one explicit day-first parser; `9e25f8b` the compression axis says kg/cm²; `66b8f7a` the layouts rendered in Arabic. `npm run verify:i18n` and the i18n catalogs are in sync in both languages. | The Arabic PDFs have been rendered and inspected as images, but not reviewed page by page by a person, and the export button has not been exercised in a browser. Arabic-Indic digits and the U+066C separator are present by codepoint, not only by eye. |
| **IV-11** - export guard and user permissions | **Fixed** | `f84fb96` the button and the action use the same permission; `a68993f` pins the per-kind mapping with a realistic permission set: Materials exports, Quality does not and opens no dialog, Costs (which reads the Materials screen) exports. Executed: `reports.component.spec.ts` = 9 of 9 SUCCESS. | Not exercised against a real signed-in role; the permission service is stubbed. |
| **IV-12** - pagination and the completeness contract for `getAll` | **Fixed** | `8cc1a7e` a short page is a server cap, not the end; `9f7bc40` keyset paging with a unique order plus the 500k numbers; `af6b6e8` a snapshot bound fixed at the first page; `a68993f` the paged read agrees with the single-shot aggregate (same count, same total, same distinct ids) and the read throws at the row ceiling instead of returning a partial set. Executed: `npm run test:node-specs` = 68 specs, 0 failed, including a positive control where a backdated insert does enter a later page without the bound. | Proven against a fixture source with the same filter and page semantics, not against the live database. |

## The full list, IV-01 to IV-15

| Finding | Status | Where |
|---|---|---|
| IV-01 - a record costed from today's unit price | Fixed | `ee84f66` - costed from its own snapshot |
| IV-02 - a missing theoretical quantity treated as zero | Fixed | `5e295c9` - unknown, not zero; spec fix `8622b10` |
| IV-03 - export path | Fixed | see the six above; `f619101` is the last step |
| IV-04 - date input / adapter | Fixed | `e06e56d`, `2cd5620` - one day-first parser, the picker reads through it |
| IV-05 - dashboard error handling | Fixed | `5103711`, `59c9518`, `5deeeea`, `abdefb5` |
| IV-06 - legacy quality verdict dropped | Fixed | `ff91fcb` |
| IV-07 - staging seed costs | Fixed | `54e9d95` - unknown, zero and positive costs |
| IV-08 - CSP check line endings and paths | Fixed | `3e85738` |
| IV-09 - CSP versus build artifacts | Fixed | `b453f29` |
| IV-10 - Arabic dates and units | Partially fixed | `ab7acc2`, `e06e56d`, `9e25f8b`, `66b8f7a`; needs a human page-by-page review |
| IV-11 - export guard | Fixed | `f84fb96`, `a68993f` |
| IV-12 - pagination completeness | Fixed | `8cc1a7e`, `9f7bc40`, `af6b6e8`, `a68993f` |
| IV-13 - foreign keys and delete behaviour | Fixed | `7fbf793` (zero FKs found), `c044fd2` (matrix, deferred FKs, 12 scenarios) |
| IV-14 - accessibility and the Arabic number separator | Fixed | `eb6016c`; the a11y pass broke two templates, repaired in `e3e9a01` |
| IV-15 - kg/cm² on the compression axis | Fixed | `9e25f8b` |

## The access model, as the owner decided it

Asked on 11 December 2026 whether the separation is one plant, several, or per line, the
owner answered: one plant, two engineers doing the entry - one on production, quality and
materials, the other on maintenance - and everything should be visible to everyone who
uses the site. His reason, in his words: "It is not a military secret"; the goal is moving
the data off paper onto the site and printing it well, without making the users or the data
hard to handle.

So the read side is intended behaviour, not a finding. `tpms_user_select` (SELECT,
`to authenticated`, `using (public.tpms_role() is not null)`) lets any signed-in account
read every row of every table, and that is what he wants. No per-plant, per-line or
per-tenant predicate is to be added, and the RLS design that was going to be proposed for
that isolation is cancelled rather than pending.

Two guards come out of the same decision.

1. **Destructive operations stay behind an admin.** A mis-tap by an entry user must not
   remove a production record. Today the split is coarser than that: on a data table the
   only policies are `tpms_admin_all` (ALL, `public.tpms_is_admin()`) and
   `tpms_user_select` (SELECT, any role), so an admin can delete and an entry user cannot
   write at all. Read from the migrations in this repository (15 tables, 35 policies) and
   from the seven data tables read on the production dashboard on 11 December 2026.

   His answer covers viewing, not writing. The entry is two named engineers - one on
   production, quality and materials, one on maintenance - so writes are scoped to a named
   entry role, or to those two named accounts, and only on the operational tables they
   actually enter: productions, production_sessions, materials, quality_tests,
   output_releases. The ordinary User role stays as it is, settings and master data are
   untouched, and DELETE stays with admin. That is a permission change on production and is
   shown to him before it is applied.
2. **A record says who entered it.** Every table already carries `created_at` and
   `updated_at`; none carries a user column. The proposal is `created_by` and `updated_by`
   defaulted to `auth.uid()` with an update trigger on `updated_by` - not an audit trail,
   just enough that a wrong figure can be traced to the person who can explain it. The two
   columns are server-side only: a value supplied by the client is never accepted for them,
   so nobody can stamp a row as someone else.

Order of work, as he set it: the full database dump first (the Free plan has no backups, so
until one is taken there is nothing to restore from), then the delete guard and the entry
stamp, then deploying the current build with CSP. The dump job and its completeness check
are in `staging/checks/db-dump/`.

## Not closed, and deliberately not closed

1. **The efficiency metric divergence.** The dashboard shows 92.3077% and the reports
   show 84.62% for the same two-line session. This is a factory definition, not a bug:
   it needs the user's decision. Nothing was unified, and Availability was not renamed
   to OEE.
2. **The Production Session unique constraint** (date + line + shift). Prepared but
   deliberately not applied: it needs confirmation that two sessions for one line, shift
   and day never legitimately occur.
3. **Deferred migrations stay unapplied**:
   `supabase/deferred-migrations/20261212_relationship_constraints.sql`,
   `20261212_conflict_scans.sql`, `20261212_indexes.sql`.
4. **Browser-level checks not performed by this agent**: clicking Export in a running
   browser, and paging through the history UI with a period change and an insert during
   paging. The component-level and paging-level proofs above stand on their own, but they
   are not the same check.
5. **The two build budget warnings**, recorded rather than silenced: initial bundle
   2.29 MB against a 2.00 MB budget (286.15 kB over) and `header.component.scss`
   18.95 kB against 18.00 kB (953 bytes over). Neither budget was raised.

## Numbers, as executed

| Check | Command | Result |
|---|---|---|
| Full Angular suite | `npm run test:safe` | 905 of 905 SUCCESS, exit 0 (at `f0f33c3`, 11 Dec 2026) |
| Compiler-free specs | `npm run test:node-specs` | 68 specs, 0 failed |
| Production build | `ng build --configuration production` | exit 0, `dist/tpms-web` 5.0 MB, 19 warnings, 0 errors |
| CSP delivery | `npm run verify:csp` | exit 0, 46 checks agree |
| CSP against the served build | `npm run smoke:csp` | RESULT: PASS |
| Release gate | `npm run test:release-gate` | 82/82 checks passed, RESULT: PASS |

Performance baseline, unchanged from the accepted measurement and not re-run since:

| Query at 500k rows | Before | After |
|---|---|---|
| Dashboard `loadAll` (full to ranged) | 6,625 ms | 1,082 ms |
| Reports `loadAll` | 11,122 ms | 1,702 ms |
| Keyset paging, per read | 891 ms | 109 ms (22 queries, 20,549 rows, 20,549 distinct ids, 8 MB heap) |

## Commits in this round

`7c02ba7` fixture adapter honours keyset filters, ordering and range ·
`e3e9a01` two mangled warning templates repaired, quality fixture pages ·
`af6b6e8` snapshot bound on keyset reads (+ the reports map change, recorded in `7f260e6`) ·
`7f260e6` note commit for that ·
`b453f29` IV-09 stale CSP handler hash removed ·
`abdefb5` IV-05 four failure shapes ·
`f619101` IV-03 Line and Product filters reach the PDF ·
`a68993f` IV-12 completeness and IV-11 per-kind export guard

## How to reproduce

```bash
npm run test:node-specs                 # 68 specs, no Angular compiler needed
npm run test:safe                       # the full Angular suite
ng build --configuration production     # run alone on a 2 GB host
npm run verify:csp && npm run smoke:csp # the policy against the built artifact
npm run test:release-gate
npm run verify:i18n
```
