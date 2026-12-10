-- ============================================================
-- PREPARED, NOT APPLIED.
-- ------------------------------------------------------------
-- F3 distinguishes "the operator did not enter a quantity" from
-- "the operator entered zero". The application now sends NULL for
-- a record whose cost cannot be known (no quantity entered, or a
-- unit cost that is not configured), instead of a fabricated 0.
--
-- public.material_records.total_cost is currently
--   numeric NOT NULL DEFAULT 0
-- so that NULL cannot be stored: the insert is rejected, or a
-- future default would silently turn "unknown" back into 0, which
-- is the exact defect F3 removes.
--
-- Apply this only with the owner's approval, in an environment
-- where the NOT NULL has been confirmed first:
--   SELECT is_nullable, column_default FROM information_schema.columns
--    WHERE table_name = 'material_records' AND column_name = 'total_cost';
--
-- After applying it, a row with total_cost IS NULL means "cost not
-- recorded", and readers must render it as such (the app already
-- does: MaterialPresentationUtil.recordCost returns null).
--
-- No backfill: existing zeros are left untouched. A previously
-- coerced zero cannot be told apart from a measured zero after the
-- fact, and rewriting history is not allowed.
-- ============================================================

ALTER TABLE public.material_records
  ALTER COLUMN total_cost DROP NOT NULL;

ALTER TABLE public.material_records
  ALTER COLUMN total_cost DROP DEFAULT;

COMMENT ON COLUMN public.material_records.total_cost IS
  'Total material cost for the record. NULL means the cost was not recorded (no quantity entered or no unit cost configured); it is not zero.';
