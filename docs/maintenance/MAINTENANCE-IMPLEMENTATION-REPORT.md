# TPMS Maintenance implementation and verification

**Ready for independent integration review.** All Maintenance code is in
`codex/tpms-maintenance-integration`. The tested code commit is
`a40d2b2b88973e30a1f43a14539e21257d92a59e` and the Instinct base is
`4a855864ca720619980ac5fa8334e933030cbfee`. The original Maintenance branch
remains available at `22ddd04034dc4bbb79c29c41147513bca8130fd6`, based on
`48b97a2374aad84b0c5654b3dd9b577b0ffbf7cc`.

| Area | Change and evidence |
|---|---|
| Data and audit | Fault requests previously shared the legacy Production form. The new Maintenance record workflow supports multiple faults, repairers and parts, version-checked updates, and before/after history. In-memory tests cover duplicate submission, stale edits, invalid references and retention of historical associations. |
| Production handoff | New faults now open the Maintenance editor with the current production date, line and shift, and an exact saved session when available. Historical scalar and event-based downtime is preserved. Protected Production utility, efficiency, trolley, quality and material conversion files have no diff against the base. |
| Reports | Scoped fault views and bilingual PDF appendices report actual repair times and known interval coverage. The sample retains 30 historical Production minutes and shows 135 Maintenance minutes separately. The selected day, line, shift and session drive the fault list. Production quantities and filter calculations are unchanged. |
| Access | Admin creates and updates. User reads. The existing permission matrix and report export guards retain their other grants. User direct URLs for create and edit were denied in the browser. |
| Ports and responsive UI | Isolated app on loopback port 4300. English desktop and mobile and Arabic RTL were checked. Resizing preserves entered form fields and filter selections even when the shell recreates the route. |
| Database | The deferred migration adds a new table, integrity checks, indexes, history trigger and narrow policies. No migration, seed, backfill or database write was executed. |

## Results

| Verification | Result |
|---|---|
| Complete Angular suite, `npm run test:safe` | 951/951 passed. Instinct's published base package reported 890/890. |
| Synthetic browser acceptance | 33/33 passed. Zero remote requests and no uncaught browser exceptions. |
| Production and isolated builds | Both passed. The production build emitted 19 warnings, including existing CommonJS dependencies and the initial-size warning. |
| English and Arabic PDF examples | Both opened, rendered and were checked on all pages. The synthetic legacy fault and matching new faults, repairers and consumed parts were present. A long bilingual report also passed the PDF pagination test. |
| Localization | Passed with the repository's `TPMS_ROOT` configured on Windows. 1,463 keys in each catalog. |
| RLS and deferred schema | Static role/table check passed. 19/19 Maintenance static schema checks passed. Real PostgreSQL execution was not tested. |
| CSP | Loopback HTTP check passed, with no inline handlers and `connect-src 'self'`. 46/46 consistency checks passed in a scratch copy after normalizing inherited CRLF in the generated configuration. |

The original Windows checkout still reports the generated configuration as
stale in `verify:csp` because that comparison uses exact line endings. The
generated file and policy were not changed by this work. The original
Production screen also logs Angular `NG0100` in the isolated dev build while
its existing history loading flag changes. The same warning was reproduced
with the original Production source from `4a85586` and the same synthetic
query adapter. The Maintenance screens and Reports Center had no Angular
console errors in the final browser run.

Operational timestamps use the device time zone. Maintenance coverage uses
explicit repair intervals and does not change or combine the factory's
historical efficiency metrics. A single Maintenance list read has a 50,000
row safety cap with an explicit failure for incomplete results. Use a smaller
date range if the cap is reached.

Original `main` was verified clean at `6f19f7a`. No push, merge, deployment,
production database write or migration execution took place. The remaining
gate is a separately authorized migration and real Supabase validation.
See [INTEGRATION.md](INTEGRATION.md) and
[DEFERRED-MIGRATION.md](DEFERRED-MIGRATION.md).
