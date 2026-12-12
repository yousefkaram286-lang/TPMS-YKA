# Maintenance feature boundary

Base: `48b97a2374aad84b0c5654b3dd9b577b0ffbf7cc` (verified Bundle 21).
Branch: `codex/tpms-maintenance`, in its own independent repository. Instinct's
branch, original main and earlier Phase 1 worktree remain untouched.

The delivered integration worktree is based on `4a855864ca720619980ac5fa8334e933030cbfee`;
see [INTEGRATION.md](INTEGRATION.md) for the tested delivery. This plan records
the original agreed starting point.

## Contracts

- Dedicated Dashboard, Records, Request, History, Parts Usage and Repairers views.
- One record per fault; multiple faults on a line/date/shift are valid.
- Multiple existing-user/external repairers; multiple consumed parts and units.
  No money, inventory deduction, stock API or inventory transaction.
- Atomic writes with optimistic version checks and server-maintained audit
  snapshots. No delete operation or historical backfill.
- Admin: create/update. User: read. PDF uses existing reports:export permission.
  Existing section permissions stay unchanged.
- Yesterday is the editable operating-date default. Full timestamps produce
  duration; incomplete intervals remain unknown. No shift-clock inference.
- Overlapping maintenance intervals are unioned per line. Legacy Production
  downtime is separately labelled and is never added into the new interval total.
  Existing Production/efficiency formulas and rows are not changed.
- Maintenance is the new fault-entry surface; old Production events remain
  legacy records without migration or deletion.
- Production-related PDFs get a read-only fault appendix and explicit scope.
  A failed Maintenance read is visible, never silently treated as an empty set.
- Database DDL remains deferred/unapplied. Tests are synthetic/in-memory only.

## Integration surface

New feature files are under src/app/features/maintenance. Small additive shared
hunks cover routes/navigation/permissions, translations, isolated providers,
Production fault-entry handoff and PDF wiring. Instinct must reconcile these
hunks with its own newer changes; no existing paging or bugfix is replaced.

## Delivery

Small logical commits, focused tests per code slice, complete suite and production
and isolated builds. Deliver a verified Git bundle, deferred migration instructions
and explicit integration notes. No push, merge, deployment, database writes,
automatic seed/backfill or migration execution.
