-- ============================================================
-- TPMS staging — RLS sanity check (read-only)
-- ------------------------------------------------------------
-- Run after the migrations. Every row in the first result must show
-- relrowsecurity = true; the second lists the policies so a non-admin write
-- policy is visible rather than assumed absent.
-- ============================================================

-- 1. RLS on every table in the public schema
SELECT relname AS table_name, relrowsecurity AS rls_enabled
FROM pg_class
WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace
ORDER BY relname;

-- 2. Every policy, with its command and its check
SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, cmd, policyname;

-- 3. Any write policy that is NOT admin-gated: this must return no rows
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND cmd IN ('INSERT', 'UPDATE', 'DELETE')
  AND coalesce(qual, '') NOT LIKE '%admin%'
  AND coalesce(with_check, '') NOT LIKE '%admin%'
ORDER BY tablename, cmd;
