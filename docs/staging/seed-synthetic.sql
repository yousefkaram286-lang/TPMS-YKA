-- ============================================================
-- TPMS staging — synthetic seed (no production data)
-- ------------------------------------------------------------
-- Every row here is invented for testing. Names, quantities and prices are
-- round numbers chosen to make a wrong total obvious. Run after the migrations
-- in migrations-order.md, on a staging database only.
-- ============================================================

BEGIN;

-- Master data ---------------------------------------------------------------
INSERT INTO public.lines (id, name, active) VALUES
  ('stg-line-1', 'Line 1 - Heavy', true),
  ('stg-line-2', 'Line 2 - Standard', true),
  ('stg-line-5', 'Line 5 - Interlock', false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.shifts (id, name, start_time, end_time, active) VALUES
  ('stg-shift-day', 'Day', '07:00', '15:00', true),
  ('stg-shift-night', 'Night', '23:00', '07:00', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.machines (id, name, active) VALUES
  ('stg-machine-1', 'Press A', true),
  ('stg-machine-2', 'Press B', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.products (id, name, product_area, standard_strength, standard_height, standard_weight, active) VALUES
  ('stg-product-20', 'Block 20', 0.2, 15, 200, 99, true),
  ('stg-product-15', 'Block 15', 0.2, 12, 200, 99, true)
ON CONFLICT (id) DO NOTHING;

-- Materials: one priced, one deliberately unpriced, so "unknown cost" is testable.
INSERT INTO public.materials (id, name, unit, conversion_kg_per_m3, active) VALUES
  ('stg-mat-cement', 'Cement', 'kg', 1300, true),
  ('stg-mat-sand', 'Sand', 'kg', 1625, true),
  ('stg-mat-aggregate', 'Aggregate', 'kg', 1550, true),
  ('stg-mat-water', 'Water', 'L', 1000, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.unit_costs (id, material_id, unit_cost, unit, demo) VALUES
  ('stg-uc-cement', 'stg-mat-cement', 0.24, 'kg', false)
  -- Sand, Aggregate and Water are left without a unit cost on purpose.
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.recipes (id, product_id, items, demo) VALUES
  ('stg-recipe-20', 'stg-product-20',
   '[{"materialId":"stg-mat-cement","quantity":300},{"materialId":"stg-mat-sand","quantity":900},{"materialId":"stg-mat-aggregate","quantity":1200},{"materialId":"stg-mat-water","quantity":150}]'::jsonb, false)
ON CONFLICT (id) DO NOTHING;

-- A production session with two downtime events, one of them long -------------
INSERT INTO public.production_sessions
  (id, date, shift_id, line_id, supervisor, overtime, overtime_hours, daily_line_time, downtime_events, notes)
VALUES
  ('stg-session-1', '2026-12-09', 'stg-shift-day', 'stg-line-1', 'Staging Supervisor', true, 1,
   '[]'::jsonb,
   '[{"durationMinutes":30,"reason":"Power cut","notes":"Grid failure"},{"durationMinutes":15,"reason":"Mould change","notes":""}]'::jsonb,
   'Synthetic session for staging tests')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.productions
  (id, session_id, date, shift_id, line_id, machine_id, supervisor, product_id, pieces_per_press, presses, produced)
VALUES
  ('stg-prod-1', 'stg-session-1', '2026-12-09', 'stg-shift-day', 'stg-line-1', 'stg-machine-1', 'Staging Supervisor', 'stg-product-20', 12, 150, 1800)
ON CONFLICT (id) DO NOTHING;

-- Material records: a priced one, an unpriced one, and a zero-quantity one -----
INSERT INTO public.material_records (id, date, line_id, shift_id, product_id, mix_count, materials, total_cost) VALUES
  ('stg-matrec-priced', '2026-12-09', 'stg-line-1', 'stg-shift-day', 'stg-product-20', 20,
   '[{"materialId":"stg-mat-cement","materialName":"Cement","unit":"kg","standardPerMix":300,"actualPerMix":300}]'::jsonb, 1440),
  ('stg-matrec-unpriced', '2026-12-09', 'stg-line-2', 'stg-shift-day', 'stg-product-20', 5,
   '[{"materialId":"stg-mat-sand","materialName":"Sand","unit":"kg","standardPerMix":900,"actualPerMix":900}]'::jsonb, 0),
  ('stg-matrec-zero', '2026-12-09', 'stg-line-2', 'stg-shift-night', 'stg-product-20', 1,
   '[{"materialId":"stg-mat-cement","materialName":"Cement","unit":"kg","standardPerMix":300,"actualPerMix":0}]'::jsonb, 0)
ON CONFLICT (id) DO NOTHING;

-- Quality: one passing test, one failing test, one with no configuration ------
INSERT INTO public.quality_tests (id, date, product_id, product_name, line_id, line_name, test_date, result, samples) VALUES
  ('stg-quality-pass', '2026-12-09', 'stg-product-20', 'Block 20', 'stg-line-1', 'Line 1 - Heavy', '2026-12-09', 'PASS',
   '[{"sampleNumber":1,"actualHeight":200,"actualWeight":99,"load":4,"compression":20,"compressionResult":"PASS"}]'::jsonb),
  ('stg-quality-fail', '2026-12-09', 'stg-product-20', 'Block 20', 'stg-line-2', 'Line 2 - Standard', '2026-12-09', 'FAIL',
   '[{"sampleNumber":1,"actualHeight":200,"actualWeight":99,"load":1,"compression":5,"compressionResult":"FAIL"}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- Output release that matches the production row ------------------------------
INSERT INTO public.output_releases
  (id, release_date, line_id, product_id, released_quantity, data_source, notes)
VALUES
  ('stg-release-1', '2026-12-09', 'stg-line-1', 'stg-product-20', 1750, 'NEW_FORM', 'Synthetic release')
ON CONFLICT (id) DO NOTHING;

COMMIT;

-- What this seed is designed to catch
-- -----------------------------------
-- 1. A zero read as "not recorded": the zero-quantity material row must show 0,
--    and the unpriced row must show "not configured", never 0.00 cost.
-- 2. A missing unit cost becoming a fabricated price: Sand has no unit cost, so
--    its cost must stay unknown.
-- 3. Downtime without a reason: the seed carries reasons, and the form refuses a
--    duration with none, so a saved row here is valid by construction.
-- 4. Release totals: 1750 released against 1800 produced is a deliberate gap for
--    the consistency checks to report.
