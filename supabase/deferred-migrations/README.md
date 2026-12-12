# Deferred migrations

Nothing in this folder is applied by the app, by `staging/bootstrap.mjs`, or by
`supabase db push`. Each file is prepared for review, applied by hand after its
preconditions are met, and recorded in the migration history like any other.

| file | what it does | precondition |
| --- | --- | --- |
| `20261212_relationship_constraints.sql` | foreign keys between the operating tables and the master data, plus the mapping-table uniques and the Output Release idempotency key | the read-only audit `staging/checks/integrity-audit.mjs` reports no orphans, no invalid references and no duplicate mappings |
| `20261211122855_maintenance_records.sql` | the Maintenance table, lookup indexes, the validation/audit trigger and the Maintenance policies (Admin insert/update, both roles read, neither deletes) | applied only on a separate local or staging database first, after an explicit authorization; the app that reads the table is published after the schema, never before |
| `20261213_entry_guard_and_stamp.sql` | INSERT and UPDATE on the five operating tables for accounts listed in `public.entry_operators` (plus the admin), DELETE left with the admin only, and `created_by` / `updated_by` assigned server-side from `auth.uid()` by a trigger that overwrites anything the client sent | a verified database dump exists; the two operators' profile ids are filled in by hand; the owner has approved widening writes on production |
| `20261212_conflict_scans.sql` | the read-only queries that audit uses, kept next to the constraint so the check and the constraint cannot drift apart | none, read-only |

Why deferred rather than applied: adding a foreign key to a table that already
holds orphan rows fails, and the fix for an orphan is a decision about real
factory data (re-point it, deactivate the master row, or accept it). None of that
is done automatically here.
