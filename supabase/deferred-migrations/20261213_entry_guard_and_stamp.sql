-- Deferred migration: an entry guard that lets named operators write and keeps
-- delete with the admin, plus a server-side stamp of who entered a row.
--
-- NOT applied, and not applied by anything: this folder is excluded from
-- `supabase db push`, from staging/bootstrap.mjs and from the app. Read
-- supabase/deferred-migrations/README.md first.
--
-- NOT EXECUTED ANYWHERE YET, including on a local scratch database. No migration
-- runs until the owner authorises one, so this file has been written and read,
-- not run. Its syntax and its effect are therefore unproven, and the checks in
-- section 5 are what would prove them.
--
-- Why it exists. Today the only write policy on a data table is
-- `tpms_admin_all` (FOR ALL, `tpms_is_admin()`); the other policy is a SELECT
-- for any signed-in account. So a non-admin cannot insert at all, and an admin
-- can delete. The owner's decision on 11 December 2026 was: the two named
-- engineers who enter data must be able to enter it, and a mis-tap must not
-- remove a production record. That needs the write side split, not just
-- narrowed.
--
-- Scope, exactly:
--   * INSERT and UPDATE, only on the five operating tables the two engineers
--     enter: productions, production_sessions, material_records, quality_tests,
--     output_releases.
--   * Only for accounts listed by hand in public.entry_operators, plus the
--     admin (who already has ALL and keeps it).
--   * DELETE: no new policy. The only permissive policy that grants DELETE stays
--     `tpms_admin_all`, so delete remains admin-only by construction, not by a
--     check inside the app.
--   * Untouched: the ordinary User read policy, every master-data table
--     (materials, products, lines, machines, shifts, recipes, unit_costs,
--     product_machine_configs), settings, and profiles.
--
-- The stamp. created_by and updated_by are set by a BEFORE trigger from
-- auth.uid() and overwrite whatever the request sent, so a client cannot write
-- another person's id into either column. They are not an audit trail: they
-- record the last writer, not a history.
--
-- Preconditions before this file is applied by hand:
--   1. A database dump exists and has been verified (staging/checks/db-dump/).
--      The Free plan has no backups, so this is the only restore point.
--   2. The two operators' profile ids are known. Fill them into
--      public.entry_operators below, by id, not by username. Read the ids from
--      public.profiles in that dump.
--   3. The owner has approved the permission change. Widening writes on
--      production is his decision, not a technical detail.
--
-- Rollback is at the bottom of the file.

begin;

-- ── 1. who may enter data ─────────────────────────────────────────────────
create table if not exists public.entry_operators (
  user_id  uuid primary key references public.profiles(id) on delete cascade,
  note     text,
  added_at timestamptz not null default now()
);

comment on table public.entry_operators is
  'Accounts allowed to insert and update the operating tables. Maintained by hand. '
  'Delete stays with tpms_admin_all; this table grants no delete.';

alter table public.entry_operators enable row level security;

drop policy if exists entry_operators_admin_all on public.entry_operators;
create policy entry_operators_admin_all on public.entry_operators
  for all
  to authenticated
  using (public.tpms_is_admin())
  with check (public.tpms_is_admin());

revoke all on public.entry_operators from anon;

-- The membership test. SECURITY DEFINER for the same reason tpms_role() is: it
-- reads a table the caller cannot read, without recursing through RLS.
create or replace function public.tpms_is_entry_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.entry_operators eo
      join public.profiles p on p.id = eo.user_id
     where eo.user_id = auth.uid()
       and p.active = true
  )
$$;

revoke all on function public.tpms_is_entry_operator() from anon;

-- ── 2. the entry stamp ────────────────────────────────────────────────────
-- Columns are nullable on purpose: rows written before this migration keep
-- NULL, which reads as "entered before we recorded it". Do not backfill them
-- with a guess.
alter table public.productions         add column if not exists created_by uuid;
alter table public.productions         add column if not exists updated_by uuid;
alter table public.production_sessions add column if not exists created_by uuid;
alter table public.production_sessions add column if not exists updated_by uuid;
alter table public.material_records    add column if not exists created_by uuid;
alter table public.material_records    add column if not exists updated_by uuid;
alter table public.quality_tests       add column if not exists created_by uuid;
alter table public.quality_tests       add column if not exists updated_by uuid;
alter table public.output_releases     add column if not exists created_by uuid;
alter table public.output_releases     add column if not exists updated_by uuid;

-- The stamp is assigned here, not by the request. Assigning NEW.* from
-- auth.uid() overwrites any value the client sent, which a DEFAULT would not:
-- a default only applies when the column is absent from the insert.
create or replace function public.tpms_stamp_entered()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;   -- never rewritten by an update
  end if;
  new.updated_by := auth.uid();
  return new;
end
$$;

drop trigger if exists tpms_stamp_entered on public.productions;
create trigger tpms_stamp_entered before insert or update on public.productions
  for each row execute function public.tpms_stamp_entered();

drop trigger if exists tpms_stamp_entered on public.production_sessions;
create trigger tpms_stamp_entered before insert or update on public.production_sessions
  for each row execute function public.tpms_stamp_entered();

drop trigger if exists tpms_stamp_entered on public.material_records;
create trigger tpms_stamp_entered before insert or update on public.material_records
  for each row execute function public.tpms_stamp_entered();

drop trigger if exists tpms_stamp_entered on public.quality_tests;
create trigger tpms_stamp_entered before insert or update on public.quality_tests
  for each row execute function public.tpms_stamp_entered();

drop trigger if exists tpms_stamp_entered on public.output_releases;
create trigger tpms_stamp_entered before insert or update on public.output_releases
  for each row execute function public.tpms_stamp_entered();

-- ── 3. the write policies ─────────────────────────────────────────────────
-- Permissive policies are ORed, so adding INSERT and UPDATE here cannot take
-- anything away from tpms_admin_all. DELETE is deliberately absent: with no
-- policy granting it to a non-admin, a delete from an entry account is refused.

-- productions
drop policy if exists tpms_entry_insert on public.productions;
create policy tpms_entry_insert on public.productions
  for insert to authenticated
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());
drop policy if exists tpms_entry_update on public.productions;
create policy tpms_entry_update on public.productions
  for update to authenticated
  using (public.tpms_is_entry_operator() or public.tpms_is_admin())
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());

-- production_sessions
drop policy if exists tpms_entry_insert on public.production_sessions;
create policy tpms_entry_insert on public.production_sessions
  for insert to authenticated
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());
drop policy if exists tpms_entry_update on public.production_sessions;
create policy tpms_entry_update on public.production_sessions
  for update to authenticated
  using (public.tpms_is_entry_operator() or public.tpms_is_admin())
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());

-- material_records
drop policy if exists tpms_entry_insert on public.material_records;
create policy tpms_entry_insert on public.material_records
  for insert to authenticated
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());
drop policy if exists tpms_entry_update on public.material_records;
create policy tpms_entry_update on public.material_records
  for update to authenticated
  using (public.tpms_is_entry_operator() or public.tpms_is_admin())
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());

-- quality_tests
drop policy if exists tpms_entry_insert on public.quality_tests;
create policy tpms_entry_insert on public.quality_tests
  for insert to authenticated
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());
drop policy if exists tpms_entry_update on public.quality_tests;
create policy tpms_entry_update on public.quality_tests
  for update to authenticated
  using (public.tpms_is_entry_operator() or public.tpms_is_admin())
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());

-- output_releases
drop policy if exists tpms_entry_insert on public.output_releases;
create policy tpms_entry_insert on public.output_releases
  for insert to authenticated
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());
drop policy if exists tpms_entry_update on public.output_releases;
create policy tpms_entry_update on public.output_releases
  for update to authenticated
  using (public.tpms_is_entry_operator() or public.tpms_is_admin())
  with check (public.tpms_is_entry_operator() or public.tpms_is_admin());

commit;

-- ── 4. fill in the operators (by hand, after reading the ids from the dump) ─
-- insert into public.entry_operators (user_id, note) values
--   ('00000000-0000-0000-0000-000000000000', 'production, quality, materials'),
--   ('00000000-0000-0000-0000-000000000000', 'maintenance');

-- ── 5. checks to run by hand after applying ───────────────────────────────
-- Read-only. Each must return what the comment says, and the run is only
-- meaningful if it can fail:
--
--   -- every operating table carries both columns and the trigger
--   select c.relname, count(a.attname) filter (where a.attname in ('created_by','updated_by')) as stamp_cols,
--          (select count(*) from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'tpms_stamp_entered') as trigger
--     from pg_class c join pg_namespace n on n.oid = c.relnamespace
--     left join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
--    where n.nspname = 'public'
--      and c.relname in ('productions','production_sessions','material_records','quality_tests','output_releases')
--    group by c.relname, c.oid
--    order by 1;
--   -- expect stamp_cols = 2 and trigger = 1 on all five rows
--
--   -- no non-admin policy grants DELETE anywhere
--   select tablename, policyname, cmd from pg_policies
--    where schemaname = 'public' and cmd in ('DELETE','ALL')
--    order by 1,2;
--   -- expect only tpms_admin_all rows
--
--   -- the read policy is untouched
--   select tablename, policyname, cmd, qual from pg_policies
--    where schemaname = 'public' and policyname = 'tpms_user_select' order by 1;
--   -- expect using (tpms_role() is not null) on every table that had it

-- ── 6. rollback ───────────────────────────────────────────────────────────
-- begin;
--   drop policy if exists tpms_entry_insert on public.productions;
--   drop policy if exists tpms_entry_update on public.productions;
--   drop policy if exists tpms_entry_insert on public.production_sessions;
--   drop policy if exists tpms_entry_update on public.production_sessions;
--   drop policy if exists tpms_entry_insert on public.material_records;
--   drop policy if exists tpms_entry_update on public.material_records;
--   drop policy if exists tpms_entry_insert on public.quality_tests;
--   drop policy if exists tpms_entry_update on public.quality_tests;
--   drop policy if exists tpms_entry_insert on public.output_releases;
--   drop policy if exists tpms_entry_update on public.output_releases;
--   drop trigger if exists tpms_stamp_entered on public.productions;
--   drop trigger if exists tpms_stamp_entered on public.production_sessions;
--   drop trigger if exists tpms_stamp_entered on public.material_records;
--   drop trigger if exists tpms_stamp_entered on public.quality_tests;
--   drop trigger if exists tpms_stamp_entered on public.output_releases;
--   drop function if exists public.tpms_stamp_entered();
--   drop function if exists public.tpms_is_entry_operator();
--   drop table if exists public.entry_operators;
--   -- the four added columns are left in place on purpose: dropping a column
--   -- throws away recorded history, and a nullable unused column costs nothing.
-- commit;
