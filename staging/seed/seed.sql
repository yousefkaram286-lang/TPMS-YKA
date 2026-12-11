-- SYNTHETIC STAGING SEED. Every value is invented. No real people, no real
-- credentials, no production data. Safe to re-run: it uses fixed ids and
-- ON CONFLICT DO NOTHING.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'staging-admin@example.invalid'),
  ('00000000-0000-4000-8000-0000000000b2', 'staging-user@example.invalid')
ON CONFLICT DO NOTHING;
INSERT INTO public.profiles (id, username, display_name, role, active) VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'staging-admin', 'Staging Administrator', 'Admin', true),
  ('00000000-0000-4000-8000-0000000000b2', 'staging-user', 'Staging User', 'User', true)
ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, username = EXCLUDED.username, display_name = EXCLUDED.display_name;

INSERT INTO public.lines (id, name) VALUES ('stg-line-1', 'Staging Line 1'), ('stg-line-2', 'Staging Line 2') ON CONFLICT DO NOTHING;
INSERT INTO public.shifts (id, name, start_time, end_time) VALUES ('stg-shift', 'Staging Day', '08:00', '15:30') ON CONFLICT DO NOTHING;
INSERT INTO public.products (id, name, name_ar, type, pieces_per_press, product_area, standard_strength, standard_height, standard_weight) VALUES
  ('stg-block', 'Staging Block', 'بلوك تجريبي', 'BLOCK', 10.5, 400, 45, 10, 12),
  ('stg-solid', 'Staging Solid', 'مصمت تجريبي', 'SOLID', 64, 300, 180, 12, 3.7) ON CONFLICT DO NOTHING;
INSERT INTO public.line_products (id, line_id, product_id) VALUES
  ('stg-lp-1', 'stg-line-1', 'stg-block'), ('stg-lp-2', 'stg-line-1', 'stg-solid'),
  ('stg-lp-3', 'stg-line-2', 'stg-block'), ('stg-lp-4', 'stg-line-2', 'stg-solid') ON CONFLICT DO NOTHING;
INSERT INTO public.materials (id, name, unit, conversion_kg_per_m3) VALUES
  ('stg-cement', 'Cement', 'kg', NULL), ('stg-sand', 'Sand', 'kg', 1625),
  ('stg-agg', 'Aggregate', 'kg', 1550), ('stg-water', 'Water', 'L', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.unit_costs (id, material_id, unit_cost, unit, demo) VALUES
  ('stg-uc-1', 'stg-cement', 2, 'kg', false), ('stg-uc-2', 'stg-sand', 0.4, 'kg', false),
  ('stg-uc-3', 'stg-agg', 0.5, 'kg', false) ON CONFLICT DO NOTHING;
INSERT INTO public.recipes (id, product_id, items, demo) VALUES
  ('stg-recipe-1', 'stg-block', '[{"materialId":"stg-cement","quantity":100},{"materialId":"stg-sand","quantity":1625},{"materialId":"stg-agg","quantity":1550},{"materialId":"stg-water","quantity":0}]', false) ON CONFLICT DO NOTHING;
INSERT INTO public.machines (id, name, line_id) VALUES ('stg-machine-1', 'Staging Press 1', 'stg-line-1') ON CONFLICT DO NOTHING;
INSERT INTO public.product_machine_configs (id, product_id, machine_id, pieces_per_press) VALUES ('stg-pmc-1', 'stg-block', 'stg-machine-1', 10) ON CONFLICT DO NOTHING;

-- Fourteen days x two lines x two products, deterministic.
INSERT INTO public.production_sessions (id, date, shift_id, line_id, overtime, overtime_hours, daily_line_time)
SELECT 'stg-session-' || d || '-' || l, to_char(DATE '2026-12-10' - d, 'YYYY-MM-DD'), 'stg-shift', 'stg-line-' || l, d % 3 = 0, CASE WHEN d % 3 = 0 THEN 1.5 ELSE 0 END,
  jsonb_build_array(jsonb_build_object('lineId', 'stg-line-' || l, 'overtimeHours', CASE WHEN d % 3 = 0 THEN 1.5 ELSE 0 END, 'downtimeMinutes', 10 + d * 5 + l * 15, 'downtimeReason', 'Mixer cleaning', 'notes', ''))
FROM generate_series(0, 13) d, generate_series(1, 2) l ON CONFLICT DO NOTHING;
INSERT INTO public.productions (id, session_id, date, shift_id, line_id, product_id, pieces_per_press, presses, produced)
SELECT 'stg-prod-' || d || '-' || l || '-' || p, 'stg-session-' || d || '-' || l, to_char(DATE '2026-12-10' - d, 'YYYY-MM-DD'), 'stg-shift', 'stg-line-' || l,
  CASE p WHEN 1 THEN 'stg-block' ELSE 'stg-solid' END, CASE p WHEN 1 THEN 10.5 ELSE 64 END, 80 + d * 7 + l * 11 + p * 5,
  round(((80 + d * 7 + l * 11 + p * 5) * CASE p WHEN 1 THEN 10.5 ELSE 64 END)::numeric, 2)
FROM generate_series(0, 13) d, generate_series(1, 2) l, generate_series(1, 2) p ON CONFLICT DO NOTHING;
INSERT INTO public.material_records (id, date, line_id, shift_id, product_id, mix_count, materials, total_cost)
SELECT 'stg-mat-' || d || '-' || l, to_char(DATE '2026-12-10' - d, 'YYYY-MM-DD'), 'stg-line-' || l, 'stg-shift', 'stg-block', 2,
  jsonb_build_array(
    jsonb_build_object('materialId','stg-cement','materialName','Cement','unit','kg','actualQuantity',200 + d),
    jsonb_build_object('materialId','stg-sand','materialName','Sand','unit','kg','actualQuantity',3250),
    jsonb_build_object('materialId','stg-agg','materialName','Aggregate','unit','kg','actualQuantity',NULL),
    jsonb_build_object('materialId','stg-water','materialName','Water','unit','L','actualQuantity',0)),
  -- Cost fixtures: every third day records no cost at all (unknown), every third a
  -- genuine zero, and the rest a positive stored total. A report that treats an
  -- unknown cost as zero, or re-prices a stored one, shows up against this seed.
  CASE d % 3 WHEN 0 THEN NULL WHEN 1 THEN 0 ELSE round(((80 + d * 7) * 2.35)::numeric, 2) END
FROM generate_series(0, 13) d, generate_series(1, 2) l ON CONFLICT DO NOTHING;
INSERT INTO public.quality_tests (id, date, product_id, product_name, line_id, line_name, test_date, samples)
SELECT 'stg-q-' || d || '-' || l, to_char(DATE '2026-12-10' - d, 'YYYY-MM-DD'), 'stg-block', 'Staging Block', 'stg-line-' || l, 'Staging Line ' || l, to_char(DATE '2026-12-10' - d, 'YYYY-MM-DD'),
  jsonb_build_array(
    jsonb_build_object('sampleNumber',1,'actualHeight',200,'actualWeight',99,'load',4,'compression',20,'compressionResult','PASS'),
    jsonb_build_object('sampleNumber',2,'actualHeight',200,'actualWeight',99,'load',4,'compression',20,'compressionResult','PASS'),
    jsonb_build_object('sampleNumber',3,'actualHeight',200,'actualWeight',99,'load',4,'compression',12,'compressionResult','FAIL'))
FROM generate_series(0, 13) d, generate_series(1, 2) l ON CONFLICT DO NOTHING;
INSERT INTO public.output_releases (id, release_date, line_id, product_id, released_quantity, data_source)
SELECT 'stg-rel-' || d || '-' || l, to_char(DATE '2026-12-10' - d, 'YYYY-MM-DD'), 'stg-line-' || l, 'stg-block', 500 + d * 10, 'MANUAL_ENTRY'
FROM generate_series(0, 13) d, generate_series(1, 2) l ON CONFLICT DO NOTHING;
