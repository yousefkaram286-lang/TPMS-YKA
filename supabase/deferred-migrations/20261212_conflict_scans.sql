-- Read-only scans that must be empty (or understood) before
-- 20261212_relationship_constraints.sql is applied or validated.
-- Nothing here writes. Run each block, look at the count, decide per row.

-- 1. Orphans: operating rows pointing at master data that no longer exists.
select 'productions.line_id' as reference, count(*) from public.productions p
  where p.line_id is not null and not exists (select 1 from public.lines l where l.id = p.line_id)
union all
select 'productions.product_id', count(*) from public.productions p
  where p.product_id is not null and not exists (select 1 from public.products x where x.id = p.product_id)
union all
select 'productions.shift_id', count(*) from public.productions p
  where p.shift_id is not null and not exists (select 1 from public.shifts s where s.id = p.shift_id)
union all
select 'productions.session_id', count(*) from public.productions p
  where p.session_id is not null and not exists (select 1 from public.production_sessions s where s.id = p.session_id)
union all
select 'production_sessions.line_id', count(*) from public.production_sessions s
  where s.line_id is not null and not exists (select 1 from public.lines l where l.id = s.line_id)
union all
select 'material_records.line_id', count(*) from public.material_records m
  where m.line_id is not null and not exists (select 1 from public.lines l where l.id = m.line_id)
union all
select 'material_records.product_id', count(*) from public.material_records m
  where m.product_id is not null and not exists (select 1 from public.products x where x.id = m.product_id)
union all
select 'quality_tests.product_id', count(*) from public.quality_tests q
  where q.product_id is not null and not exists (select 1 from public.products x where x.id = q.product_id)
union all
select 'quality_tests.production_record_id', count(*) from public.quality_tests q
  where q.production_record_id is not null and not exists (select 1 from public.productions p where p.id = q.production_record_id)
union all
select 'output_releases.line_id', count(*) from public.output_releases r
  where r.line_id is not null and not exists (select 1 from public.lines l where l.id = r.line_id)
union all
select 'output_releases.product_id', count(*) from public.output_releases r
  where r.product_id is not null and not exists (select 1 from public.products x where x.id = r.product_id)
union all
select 'unit_costs.material_id', count(*) from public.unit_costs c
  where c.material_id is not null and not exists (select 1 from public.materials m where m.id = c.material_id)
union all
select 'recipes.product_id', count(*) from public.recipes r
  where r.product_id is not null and not exists (select 1 from public.products x where x.id = r.product_id)
union all
select 'machines.line_id', count(*) from public.machines m
  where m.line_id is not null and not exists (select 1 from public.lines l where l.id = m.line_id);

-- 2. Duplicate mappings.
select 'line_products' as table_name, line_id, product_id, count(*)
  from public.line_products group by 1,2,3 having count(*) > 1
union all
select 'product_machine_configs', product_id, machine_id, count(*)
  from public.product_machine_configs group by 1,2,3 having count(*) > 1;

-- 3. Duplicate submissions (the idempotency keys that would block the unique index).
select 'output_releases' as table_name, idempotency_key, count(*)
  from public.output_releases where idempotency_key is not null
  group by 1,2 having count(*) > 1
union all
select 'quality_tests', submission_id, count(*)
  from public.quality_tests where submission_id is not null
  group by 1,2 having count(*) > 1;

-- 4. Sessions that a unique (date, line_id, shift_id) would refuse.
select date, line_id, shift_id, count(*) from public.production_sessions
  group by 1,2,3 having count(*) > 1;

-- 5. Master rows that are only referenced and would become undeletable:
--    listed so the user can decide between deactivation and a different policy.
select 'lines' as master, l.id, l.name, l.active,
       (select count(*) from public.productions p where p.line_id = l.id) as productions,
       (select count(*) from public.material_records m where m.line_id = l.id) as materials,
       (select count(*) from public.output_releases r where r.line_id = l.id) as releases
  from public.lines l order by 5 desc;

-- 6. Rows with a missing operational quantity (recorded, not zero) so a
--    "null vs zero" review can start from the data rather than from the code.
select 'material_records.total_cost is null' as finding, count(*)
  from public.material_records where total_cost is null
union all
select 'quality_tests.samples is null', count(*) from public.quality_tests where samples is null
union all
select 'productions.presses is null', count(*) from public.productions where presses is null;
