-- DEFERRED / UNAPPLIED. Created with Supabase CLI migration new.
-- Apply only after explicit owner approval and review of the existing migration
-- dependency order. No legacy Production/master row is updated or backfilled.
BEGIN;
CREATE TABLE public.maintenance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id text NOT NULL REFERENCES public.lines(id) ON DELETE RESTRICT,
  machine_id text REFERENCES public.machines(id) ON DELETE RESTRICT,
  production_date date NOT NULL,
  shift_id text NOT NULL REFERENCES public.shifts(id) ON DELETE RESTRICT,
  -- Historical reference: a later Production edit/delete must not erase the
  -- recorded link or interfere with the existing Production save/delete path.
  -- The trigger requires a matching live session for every new association.
  session_id text,
  line_name_snapshot text NOT NULL DEFAULT '',
  machine_name_snapshot text,
  shift_name_snapshot text NOT NULL DEFAULT '',
  fault_description text NOT NULL CHECK (length(trim(fault_description)) BETWEEN 1 AND 4000),
  fault_category text NOT NULL CHECK (length(trim(fault_category)) BETWEEN 1 AND 120),
  reported_at timestamptz NOT NULL,
  started_at timestamptz,
  ended_at timestamptz,
  repair_duration_minutes numeric,
  diagnosis text NOT NULL DEFAULT '' CHECK (length(diagnosis) <= 4000),
  corrective_action text NOT NULL DEFAULT '' CHECK (length(corrective_action) <= 4000),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','COMPLETED')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  repairers jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(repairers) = 'array' AND jsonb_array_length(repairers) <= 100),
  spare_parts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(spare_parts) = 'array' AND jsonb_array_length(spare_parts) <= 100),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history) = 'array'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)),
  CHECK (status <> 'IN_PROGRESS' OR started_at IS NOT NULL),
  CHECK (status <> 'COMPLETED' OR (started_at IS NOT NULL AND ended_at IS NOT NULL)),
  CHECK (repair_duration_minutes IS NOT DISTINCT FROM CASE
    WHEN started_at IS NOT NULL AND ended_at IS NOT NULL THEN extract(epoch FROM (ended_at-started_at))/60.0 ELSE NULL END)
);
-- Deliberately NO unique line/date/shift constraint: multiple faults are valid.
CREATE INDEX maintenance_records_period_idx ON public.maintenance_records(production_date,id);
CREATE INDEX maintenance_records_line_period_idx ON public.maintenance_records(line_id,production_date,id);
CREATE INDEX maintenance_records_shift_period_idx ON public.maintenance_records(shift_id,production_date,id);
CREATE INDEX maintenance_records_session_idx ON public.maintenance_records(session_id) WHERE session_id IS NOT NULL;

ALTER TABLE public.maintenance_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.maintenance_records FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.maintenance_records TO authenticated;
CREATE POLICY maintenance_select ON public.maintenance_records FOR SELECT TO authenticated
  USING (public.tpms_role() IN ('Admin','User'));
CREATE POLICY maintenance_insert ON public.maintenance_records FOR INSERT TO authenticated
  WITH CHECK (public.tpms_is_admin());
CREATE POLICY maintenance_update ON public.maintenance_records FOR UPDATE TO authenticated
  USING (public.tpms_is_admin()) WITH CHECK (public.tpms_is_admin());
-- No DELETE grant/policy, including for Admin. No existing policy is altered.

CREATE FUNCTION public.maintenance_guard_record() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  item jsonb; old_item jsonb; normalized jsonb := '[]'::jsonb;
  seen text[] := ARRAY[]::text[]; identity_key text; person_name text;
  actor_name text; event_snapshot jsonb; old_snapshot jsonb;
BEGIN
  IF NOT public.tpms_is_admin() OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Maintenance writes require Admin' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Maintenance id is immutable' USING ERRCODE='23514'; END IF;
    NEW.created_by:=OLD.created_by; NEW.created_at:=OLD.created_at; NEW.version:=OLD.version+1;
    old_snapshot:=to_jsonb(OLD)-'history';
  ELSE
    NEW.created_by:=auth.uid(); NEW.created_at:=now(); NEW.version:=1;
  END IF;
  NEW.updated_at:=now();

  IF TG_OP='UPDATE' AND NEW.line_id=OLD.line_id THEN NEW.line_name_snapshot:=OLD.line_name_snapshot;
  ELSE
    SELECT name INTO NEW.line_name_snapshot FROM public.lines WHERE id=NEW.line_id AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active line required' USING ERRCODE='23503'; END IF;
  END IF;
  IF TG_OP='UPDATE' AND NEW.shift_id=OLD.shift_id THEN NEW.shift_name_snapshot:=OLD.shift_name_snapshot;
  ELSE
    SELECT name INTO NEW.shift_name_snapshot FROM public.shifts WHERE id=NEW.shift_id AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active shift required' USING ERRCODE='23503'; END IF;
  END IF;
  IF NEW.machine_id IS NULL THEN NEW.machine_name_snapshot:=NULL;
  ELSIF TG_OP='UPDATE' AND NEW.machine_id=OLD.machine_id AND NEW.line_id=OLD.line_id THEN NEW.machine_name_snapshot:=OLD.machine_name_snapshot;
  ELSE
    SELECT name INTO NEW.machine_name_snapshot FROM public.machines WHERE id=NEW.machine_id AND line_id=NEW.line_id AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active machine required' USING ERRCODE='23503'; END IF;
  END IF;
  IF NEW.session_id IS NOT NULL THEN
    IF TG_OP='INSERT' OR (NEW.session_id,NEW.line_id,NEW.shift_id,NEW.production_date)
        IS DISTINCT FROM (OLD.session_id,OLD.line_id,OLD.shift_id,OLD.production_date) THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.production_sessions s WHERE s.id=NEW.session_id
          AND s.line_id=NEW.line_id AND s.shift_id=NEW.shift_id AND left(s.date,10)=NEW.production_date::text
      ) THEN RAISE EXCEPTION 'Session does not match line, shift and operating date' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;

  IF jsonb_typeof(NEW.repairers) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.repairers)>100 THEN
    RAISE EXCEPTION 'Repairers must be an array of at most 100 entries' USING ERRCODE='23514';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(NEW.repairers) LOOP
    IF item->>'kind'='user' THEN
      identity_key:='u:'||coalesce(item->>'userId',''); old_item:=NULL;
      IF TG_OP='UPDATE' THEN
        SELECT value INTO old_item FROM jsonb_array_elements(OLD.repairers)
          WHERE value->>'kind'='user' AND value->>'userId'=item->>'userId' LIMIT 1;
      END IF;
      IF old_item IS NOT NULL THEN person_name:=old_item->>'name';
      ELSE
        SELECT coalesce(nullif(display_name,''),nullif(username,''),id::text) INTO person_name
          FROM public.profiles WHERE id::text=item->>'userId' AND active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Active repairer required' USING ERRCODE='23503'; END IF;
      END IF;
      item:=jsonb_build_object('kind','user','userId',item->>'userId','name',person_name);
    ELSIF item->>'kind'='external' THEN
      person_name:=trim(coalesce(item->>'name','')); identity_key:='e:'||lower(person_name);
      item:=jsonb_build_object('kind','external','name',person_name);
    ELSE RAISE EXCEPTION 'Invalid repairer kind' USING ERRCODE='23514'; END IF;
    IF length(trim(coalesce(person_name,''))) NOT BETWEEN 1 AND 200 OR identity_key=ANY(seen) THEN
      RAISE EXCEPTION 'Repairer name missing or duplicated' USING ERRCODE='23514';
    END IF;
    seen:=array_append(seen,identity_key); normalized:=normalized||jsonb_build_array(item);
  END LOOP;
  NEW.repairers:=normalized; normalized:='[]'::jsonb;
  IF jsonb_typeof(NEW.spare_parts) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.spare_parts)>100 THEN
    RAISE EXCEPTION 'Parts must be an array of at most 100 entries' USING ERRCODE='23514';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(NEW.spare_parts) LOOP
    IF jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
      OR length(trim(coalesce(item->>'name',''))) NOT BETWEEN 1 AND 200
      OR length(trim(coalesce(item->>'unit',''))) NOT BETWEEN 1 AND 40 THEN
      RAISE EXCEPTION 'Part name, positive quantity and unit required' USING ERRCODE='23514';
    END IF;
    IF (item->>'quantity')::numeric <= 0 THEN RAISE EXCEPTION 'Part quantity must be positive' USING ERRCODE='23514'; END IF;
    normalized:=normalized||jsonb_build_array(jsonb_build_object('name',trim(item->>'name'),'quantity',(item->>'quantity')::numeric,'unit',trim(item->>'unit')));
  END LOOP;
  NEW.spare_parts:=normalized;
  NEW.repair_duration_minutes:=CASE WHEN NEW.started_at IS NOT NULL AND NEW.ended_at IS NOT NULL
    THEN extract(epoch FROM (NEW.ended_at-NEW.started_at))/60.0 ELSE NULL END;
  SELECT coalesce(nullif(display_name,''),nullif(username,''),id::text) INTO actor_name FROM public.profiles WHERE id=auth.uid();
  event_snapshot:=to_jsonb(NEW)-'history';
  -- The caller can neither replace earlier history nor forge its actor/version.
  NEW.history:=(CASE WHEN TG_OP='UPDATE' THEN OLD.history ELSE '[]'::jsonb END)||jsonb_build_array(jsonb_build_object(
    'version',NEW.version,'changedAt',NEW.updated_at,'actorId',auth.uid(),'actorName',actor_name,
    'before',old_snapshot,'after',event_snapshot));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.maintenance_guard_record() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER maintenance_record_guard BEFORE INSERT OR UPDATE ON public.maintenance_records
  FOR EACH ROW EXECUTE FUNCTION public.maintenance_guard_record();
COMMENT ON TABLE public.maintenance_records IS 'Fault requests, repair history and consumed parts only. No financial or stock operations. Legacy Production data is unchanged.';
COMMIT;
