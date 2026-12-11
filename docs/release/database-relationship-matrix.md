# Database relationship matrix

Every table in `public`, what it references, and what happens when the referenced
row is deleted. Prepared for IV-13. The constraints are in
`supabase/deferred-migrations/20261212_relationship_constraints.sql` and are **not
applied**; the checks that must pass first are in
`staging/checks/integrity-audit.mjs`.

The rule behind the policy column: operating history is never deleted by
deleting something else. If a line is used by a production record, the line is
deactivated, not removed.

## Master data

| table | references | policy | constraint |
| --- | --- | --- | --- |
| `lines` | - | referenced by everything below | - |
| `products` | - | referenced by production, quality, releases, recipes | - |
| `shifts` | - | referenced by sessions and productions | - |
| `machines` | `lines.id` (nullable) | RESTRICT: a line with machines is deactivated | `machines_line_fk` |
| `materials` | - | referenced by unit costs | - |
| `profiles` | - | no operating table references it | - |

## Operating history

| table | references | policy | constraint |
| --- | --- | --- | --- |
| `production_sessions` | `lines.id`, `shifts.id` | RESTRICT | `production_sessions_line_fk`, `production_sessions_shift_fk` |
| `productions` | `lines.id`, `products.id`, `shifts.id`, `machines.id` (nullable), `production_sessions.id` (nullable) | RESTRICT on all five | `productions_line_fk`, `productions_product_fk`, `productions_shift_fk`, `productions_machine_fk`, `productions_session_fk` |
| `material_records` | `lines.id`, `shifts.id` (nullable), `products.id` (nullable) | RESTRICT | `material_records_line_fk`, `material_records_shift_fk`, `material_records_product_fk` |
| `quality_tests` | `products.id`, `lines.id` (nullable), `productions.id` (nullable, via `production_record_id`) | RESTRICT | `quality_tests_product_fk`, `quality_tests_line_fk`, `quality_tests_record_fk` |
| `output_releases` | `lines.id` (nullable), `products.id` (nullable) | RESTRICT | `output_releases_line_fk`, `output_releases_product_fk` |

`output_releases.legacy_session_id` is **not** given a foreign key: it names a
session from the pre-migration app and is not a live reference. Treating it as
one would refuse the deletion of sessions the old data no longer needs.

## Mappings and settings

| table | references | policy | unique |
| --- | --- | --- | --- |
| `line_products` | `lines.id`, `products.id` | CASCADE: a mapping is not history | `(line_id, product_id)` |
| `product_machine_configs` | `products.id`, `machines.id` | CASCADE | `(product_id, machine_id)` |
| `recipes` | `products.id` | RESTRICT | `(product_id)` |
| `unit_costs` | `materials.id` | RESTRICT | `(material_id)` |

## Submission identity

| table | what | why |
| --- | --- | --- |
| `output_releases.idempotency_key` | new column, unique when not null | two simultaneous submits of the same release produce one row; a retry after a dropped connection reuses the key |
| `output_releases.submission_id` | new column | the client-side submission identity, kept alongside the key |
| `quality_tests.submission_id` | unique when not null | the same protection for a quality submission |

Output Release is deliberately **not** unique on `(release_date, line_id,
product_id)`: a line can genuinely release the same product twice in a day, and a
different batch on the same date is normal. The uniqueness belongs to the
submission, not to the day.

## Not prepared, on purpose

A unique constraint on `production_sessions (date, line_id, shift_id)` is **not**
in the migration. Two things must be true first, and neither is established yet:

1. `staging/checks/integrity-audit.mjs` must show no duplicate `(date, line_id,
   shift_id)` rows in the real data. The query is scan 4 in
   `20261212_conflict_scans.sql`.
2. The user must confirm that the app never legitimately opens two sessions for
   the same line, shift and day. A session already holds several products (the
   `productions` rows carry `product_id`), so the constraint would not break that
   - but it would refuse a second session created by a second supervisor, which
   is a factory decision, not a schema one.

## Verified on the synthetic Postgres (2026-12-11)

`node staging/checks/fk-scenarios.mjs` - 12 scenarios, all passing:

- deleting a line that a production references is refused
- deleting a product with history is refused
- deleting a used machine is refused
- deleting a used shift is refused
- inserting a production that points at a line that does not exist is refused
- a second submit with the same idempotency key is refused
- a genuinely different release on the same date and line is allowed
- a second session for the same date, line and shift is still allowed
- deactivating a referenced line works and leaves its history intact
- deleting an unused line removes its mapping and nothing else
- deleting a production row directly is allowed: history is the leaf
- after deleting one of two productions the line is still protected by the other

The direct-SQL cases are the ones that matter: they bypass every application
guard and are refused by the database, so the guard is not decoration.

Not covered here: Supabase Auth, PostgREST behaviour, and concurrent sessions
across two real connections. The in-process Postgres serialises what it can, so
"concurrent writes" in this harness means two statements interleaved, not two
clients racing.
