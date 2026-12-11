# Schema checks

`fk-delete-check.mjs` applies the migrations in `staging/migration-order.txt` order to
an in-process Postgres and asks whether the schema protects a linked row.

Run: `node staging/checks/fk-delete-check.mjs`

Result on 2026-12-11 (head ab7acc2): public has 15 tables, 15 primary keys, 84 NOT NULL
constraints and **zero foreign keys**. Deleting a line that a production record
references succeeds, and the production is left pointing at a line that no longer
exists. So "delete blocked when links exist" is not enforced by the application and
not enforced by the database.
