-- SYNTHETIC PILOT SEED - FIXED SEED VALUE: pilot-2026-12-12
-- Every value is invented. No production row, no real person, no credential.
-- Safe to re-run: fixed ids and ON CONFLICT DO NOTHING.
--
-- Adds what staging/seed/seed.sql does not cover, so the pilot scenarios have
-- something to look at:
--   * the inactive profile that proves the denial path,
--   * fourteen maintenance faults across two lines and fourteen operating days,
--     with an optional machine, two repairers (one internal, one external),
--     spare parts with quantities and units, all three statuses, and one
--     overnight repair that crosses midnight.
-- Maintenance rows are inserted with the Admin identity the app would use,
-- because the table's guard trigger refuses any write that is not Admin.
BEGIN;

INSERT INTO public.profiles (id, username, display_name, role, active) VALUES
  ('00000000-0000-4000-8000-0000000000c3', 'staging-inactive', 'Staging Inactive', 'User', false)
ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, display_name = EXCLUDED.display_name, role = EXCLUDED.role, active = false;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

INSERT INTO public.maintenance_records (
  id, line_id, machine_id, production_date, shift_id, session_id,
  fault_description, fault_category, reported_at, started_at, ended_at, status,
  diagnosis, corrective_action, notes, repairers, spare_parts)
SELECT
  md5('stg-fault-' || d || '-' || l)::uuid,
  'stg-line-' || l,
  CASE WHEN l = 1 THEN 'stg-machine-1' ELSE NULL END,
  (DATE '2026-12-10' - d),
  'stg-shift',
  'stg-session-' || d || '-' || l,
  CASE d % 4
    WHEN 0 THEN 'Hydraulic press lost pressure during the second press cycle'
    WHEN 1 THEN 'Vibrator bearing noise above the normal level'
    WHEN 2 THEN 'Mould guide pin seized after the shift change'
    ELSE 'Conveyor belt slipped under load'
  END,
  CASE d % 4 WHEN 0 THEN 'Hydraulics' WHEN 1 THEN 'Vibration' WHEN 2 THEN 'Mould' ELSE 'Conveyor' END,
  (DATE '2026-12-10' - d) + time '09:15',
  CASE d % 4
    WHEN 0 THEN NULL
    WHEN 3 THEN (DATE '2026-12-10' - d) + time '22:00'  -- overnight repair
    ELSE (DATE '2026-12-10' - d) + time '09:40'
  END,
  CASE d % 4
    WHEN 0 THEN NULL
    WHEN 1 THEN NULL
    WHEN 2 THEN (DATE '2026-12-10' - d) + time '11:10'
    -- an overnight repair: started 22:00, ended 02:30 the next morning
    ELSE (DATE '2026-12-10' - d + 1) + time '02:30'
  END,
  CASE d % 4 WHEN 0 THEN 'OPEN' WHEN 1 THEN 'IN_PROGRESS' ELSE 'COMPLETED' END,
  CASE WHEN d % 4 >= 2 THEN 'Seal and bearing wear confirmed on inspection' ELSE '' END,
  CASE WHEN d % 4 >= 2 THEN 'Replaced the worn part and re-tested under load' ELSE '' END,
  CASE WHEN d % 4 = 3 THEN 'Repair continued past midnight; accepted as one repair' ELSE '' END,
  CASE d % 4
    WHEN 0 THEN '[]'::jsonb
    WHEN 1 THEN jsonb_build_array(jsonb_build_object('kind','user','userId','00000000-0000-4000-8000-0000000000a1'))
    ELSE jsonb_build_array(
      jsonb_build_object('kind','user','userId','00000000-0000-4000-8000-0000000000a1'),
      jsonb_build_object('kind','external','name','External Technician ' || l))
  END,
  CASE WHEN d % 4 >= 2
    THEN jsonb_build_array(
      jsonb_build_object('name','Hydraulic seal kit','quantity', 1 + d % 2,'unit','set'),
      jsonb_build_object('name','Bearing 6205','quantity', 2,'unit','piece'))
    ELSE '[]'::jsonb
  END
FROM generate_series(0, 13) d, generate_series(1, 2) l
-- the overnight case needs the start on the previous evening, not 09:40
WHERE true
ON CONFLICT (id) DO NOTHING;

COMMIT;
