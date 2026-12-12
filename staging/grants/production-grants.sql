-- The grant layer the application expects, reproduced for an empty project.
--
-- The migrations do not create it: 20260830_rbac.sql revokes everything from
-- anon and relies on the table grants a Supabase project already has. On a new
-- project the tables are created after that migration has tightened the default
-- privileges, so `authenticated` ends up with only TRUNCATE, REFERENCES and
-- TRIGGER, and every application query fails with 42501.
--
-- This file copies the grant matrix measured on the production project on
-- 2026-12-12 (read-only inventory of information_schema.role_table_grants):
--   authenticated  SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE
--   service_role   SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE
--   anon           no grant on any public table
-- It grants nothing to anon and changes no policy: RLS still decides every row.
BEGIN;
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('revoke all on table public.%I from anon', t.tablename);
    IF t.tablename = 'maintenance_records' THEN
      -- Its own migration grants SELECT, INSERT, UPDATE only, and deliberately no
      -- DELETE for anyone. Production has no such table, so the matrix above
      -- cannot speak for it: keep the narrower grant.
      EXECUTE format('grant select, insert, update on table public.%I to authenticated, service_role', t.tablename);
    ELSE
      EXECUTE format('grant select, insert, update, delete, references, trigger, truncate on table public.%I to authenticated, service_role', t.tablename);
    END IF;
  END LOOP;
END $$;
COMMIT;
