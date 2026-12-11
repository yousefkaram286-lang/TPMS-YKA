-- Deferred migration: referential integrity for the operating tables.
--
-- NOT applied. Read supabase/deferred-migrations/README.md first.
--
-- Constraints on tables that hold operating history are added NOT VALID, so the
-- file can be applied to a database that already contains rows: NOT VALID checks
-- every new write but does not scan the existing ones. Run
--   alter table <t> validate constraint <name>;
-- after staging/checks/integrity-audit.mjs reports no orphans, to promote each one
-- to a full constraint.
--
-- Deletion policy, in one line each:
--   operating history -> master data      RESTRICT  (deactivate the master row instead)
--   mapping tables                        CASCADE   (a mapping is not history)
--   machine -> line                       RESTRICT
-- No CASCADE anywhere that could delete a production record.

begin;

-- ── productions ────────────────────────────────────────────────────────────
alter table public.productions
  add constraint productions_line_fk     foreign key (line_id)    references public.lines(id)    not valid,
  add constraint productions_product_fk  foreign key (product_id) references public.products(id) not valid,
  add constraint productions_shift_fk    foreign key (shift_id)   references public.shifts(id)   not valid,
  add constraint productions_machine_fk  foreign key (machine_id) references public.machines(id) not valid,
  add constraint productions_session_fk  foreign key (session_id) references public.production_sessions(id) not valid;

-- ── production_sessions ────────────────────────────────────────────────────
alter table public.production_sessions
  add constraint production_sessions_line_fk  foreign key (line_id)  references public.lines(id)  not valid,
  add constraint production_sessions_shift_fk foreign key (shift_id) references public.shifts(id) not valid;

-- ── material_records ───────────────────────────────────────────────────────
alter table public.material_records
  add constraint material_records_line_fk    foreign key (line_id)    references public.lines(id)    not valid,
  add constraint material_records_shift_fk   foreign key (shift_id)   references public.shifts(id)   not valid,
  add constraint material_records_product_fk foreign key (product_id) references public.products(id) not valid;

-- ── quality_tests ──────────────────────────────────────────────────────────
alter table public.quality_tests
  add constraint quality_tests_product_fk  foreign key (product_id)          references public.products(id)    not valid,
  add constraint quality_tests_line_fk     foreign key (line_id)             references public.lines(id)       not valid,
  add constraint quality_tests_record_fk   foreign key (production_record_id) references public.productions(id) not valid;

-- ── output_releases ────────────────────────────────────────────────────────
alter table public.output_releases
  add constraint output_releases_line_fk    foreign key (line_id)    references public.lines(id)    not valid,
  add constraint output_releases_product_fk foreign key (product_id) references public.products(id) not valid;

-- ── machines, recipes, unit costs ──────────────────────────────────────────
alter table public.machines
  add constraint machines_line_fk foreign key (line_id) references public.lines(id) not valid;

alter table public.recipes
  add constraint recipes_product_fk foreign key (product_id) references public.products(id) not valid;

alter table public.unit_costs
  add constraint unit_costs_material_fk foreign key (material_id) references public.materials(id) not valid;

-- ── mapping tables: a mapping is not history, so it follows its parents ────
alter table public.line_products
  add constraint line_products_line_fk    foreign key (line_id)    references public.lines(id)    on delete cascade,
  add constraint line_products_product_fk foreign key (product_id) references public.products(id) on delete cascade;

alter table public.product_machine_configs
  add constraint product_machine_product_fk foreign key (product_id) references public.products(id) on delete cascade,
  add constraint product_machine_machine_fk foreign key (machine_id) references public.machines(id) on delete cascade;

-- One mapping per pair: the app already treats the pair as unique in the dialog.
create unique index if not exists line_products_line_product_key on public.line_products (line_id, product_id);
create unique index if not exists product_machine_product_machine_key on public.product_machine_configs (product_id, machine_id);
create unique index if not exists recipes_product_key on public.recipes (product_id);
create unique index if not exists unit_costs_material_key on public.unit_costs (material_id);

-- ── Output Release: one row per submit, not one row per date ───────────────
-- The release is independent of production, so several releases of different
-- products or batches can share a date and a line. What must not happen twice is
-- the same submission: the client sends an idempotency key, and a retry after a
-- dropped connection reuses it, so the second insert is refused by the database
-- rather than by a disabled button.
alter table public.output_releases
  add column if not exists idempotency_key text,
  add column if not exists submission_id   text;

create unique index if not exists output_releases_idempotency_key
  on public.output_releases (idempotency_key)
  where idempotency_key is not null;

-- ── Quality: one row per submission, so a double submit cannot duplicate it ──
create unique index if not exists quality_tests_submission_id
  on public.quality_tests (submission_id)
  where submission_id is not null;

commit;

-- Not part of this migration, deliberately: a unique constraint on
-- production_sessions (date, line_id, shift_id). One session holds several
-- products, and the constraint is only safe once staging/checks/integrity-audit.mjs
-- shows no duplicate (date, line, shift) rows and the user has confirmed that the
-- app never legitimately opens two sessions for the same line, shift and day.
-- See docs/release/database-relationship-matrix.md.
