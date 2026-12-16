-- BUG-149: atomic cooking into a configured compartment.
-- Apply after 20261216_cooking_freezer_destination.sql.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  guard_anchor constant text := $code$    IF payload ? 'freezerLayoutId' THEN
      IF action_name NOT IN ('complete_cooking','recook_meal')
         OR jsonb_typeof(payload->'freezerLayoutId') IS DISTINCT FROM 'string'
         OR btrim(coalesce(payload->>'freezerLayoutId',''))=''
         OR medium_added+small_added<=0 THEN
        RAISE EXCEPTION 'Invalid cooking freezer destination' USING ERRCODE='22023';
      END IF;
      SELECT jsonb_build_object('location',i.data->>'name','box','') INTO destination
      FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='freezer_layout' AND i.id=payload->>'freezerLayoutId'
      FOR SHARE NOWAIT;
      IF NOT FOUND OR btrim(coalesce(destination->>'location',''))='' THEN
        RAISE EXCEPTION 'Selected freezer no longer exists in this household' USING ERRCODE='22023';
      END IF;
      -- Without a compartment the existing model stores the freezer name.
      -- Do not silently merge portions from two identically named freezers.
      IF EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid
        AND i.kind='freezer_layout' AND i.id<>payload->>'freezerLayoutId'
        AND i.data->>'name'=destination->>'location') THEN
        RAISE EXCEPTION 'Selected freezer name is ambiguous' USING ERRCODE='22023';
      END IF;
    END IF;
$code$;
  guard_new constant text := $code$    IF payload ? 'freezerLayoutId' OR payload ? 'freezerBoxId' THEN
      IF action_name NOT IN ('complete_cooking','recook_meal')
         OR jsonb_typeof(payload->'freezerLayoutId') IS DISTINCT FROM 'string'
         OR btrim(coalesce(payload->>'freezerLayoutId',''))=''
         OR medium_added+small_added<=0 THEN
        RAISE EXCEPTION 'Invalid cooking freezer destination' USING ERRCODE='22023';
      END IF;
      IF payload ? 'freezerBoxId' THEN
        IF jsonb_typeof(payload->'freezerBoxId') IS DISTINCT FROM 'string'
           OR btrim(coalesce(payload->>'freezerBoxId',''))='' THEN
          RAISE EXCEPTION 'Invalid cooking freezer compartment' USING ERRCODE='22023';
        END IF;
        SELECT jsonb_build_object('location',i.data->>'name','box',b->>'id') INTO destination
        FROM public.household_items i
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
        WHERE i.household_id=hid AND i.kind='freezer_layout' AND i.id=payload->>'freezerLayoutId'
          AND b->>'id'=payload->>'freezerBoxId'
        FOR SHARE OF i NOWAIT;
        IF NOT FOUND OR btrim(coalesce(destination->>'location',''))='' THEN
          RAISE EXCEPTION 'Selected compartment no longer exists in this freezer' USING ERRCODE='22023';
        END IF;
      ELSE
        SELECT jsonb_build_object('location',i.data->>'name','box','') INTO destination
        FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='freezer_layout' AND i.id=payload->>'freezerLayoutId'
        FOR SHARE NOWAIT;
        IF NOT FOUND OR btrim(coalesce(destination->>'location',''))='' THEN
          RAISE EXCEPTION 'Selected freezer no longer exists in this household' USING ERRCODE='22023';
        END IF;
        -- Without a compartment the existing model stores the freezer name.
        -- Do not silently merge portions from two identically named freezers.
        IF EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid
          AND i.kind='freezer_layout' AND i.id<>payload->>'freezerLayoutId'
          AND i.data->>'name'=destination->>'location') THEN
          RAISE EXCEPTION 'Selected freezer name is ambiguous' USING ERRCODE='22023';
        END IF;
      END IF;
    END IF;
$code$;
  receipt_anchor constant text := $code$  IF action_name IN ('complete_cooking','recook_meal') AND payload ? 'freezerLayoutId' THEN
    result_data := result_data || jsonb_build_object('freezerLayoutId',payload->'freezerLayoutId');
  END IF;
$code$;
  receipt_new constant text := $code$  IF action_name IN ('complete_cooking','recook_meal') AND payload ? 'freezerLayoutId' THEN
    result_data := result_data || jsonb_build_object('freezerLayoutId',payload->'freezerLayoutId');
    IF payload ? 'freezerBoxId' THEN
      result_data := result_data || jsonb_build_object('freezerBoxId',payload->'freezerBoxId');
    END IF;
  END IF;
$code$;
BEGIN
  IF strpos(definition,guard_new)>0 AND strpos(definition,receipt_new)>0 THEN RETURN; END IF;
  IF length(definition)-length(replace(definition,guard_anchor,''))<>length(guard_anchor)
     OR length(definition)-length(replace(definition,receipt_anchor,''))<>length(receipt_anchor)
     OR strpos(definition,guard_new)>0 OR strpos(definition,receipt_new)>0 THEN
    RAISE EXCEPTION 'Unexpected inventory workflow version; inspect installed definition';
  END IF;
  definition := replace(definition,guard_anchor,guard_new);
  EXECUTE replace(definition,receipt_anchor,receipt_new);
END;
$migration$;

CREATE OR REPLACE FUNCTION public.complete_cooking_with_compartment(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_payload->'freezerLayoutId') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_payload->'freezerBoxId') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'A freezer compartment is required' USING ERRCODE='22023';
  END IF;
  RETURN public._apply_inventory_workflow(p_household_id,p_operation_id,'complete_cooking',p_payload);
END;
$$;

CREATE OR REPLACE FUNCTION public.recook_meal_with_compartment(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_payload->'freezerLayoutId') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_payload->'freezerBoxId') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'A freezer compartment is required' USING ERRCODE='22023';
  END IF;
  RETURN public._apply_inventory_workflow(p_household_id,p_operation_id,'recook_meal',p_payload);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_cooking_with_compartment(uuid,uuid,jsonb),public.recook_meal_with_compartment(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_cooking_with_compartment(uuid,uuid,jsonb),public.recook_meal_with_compartment(uuid,uuid,jsonb) TO authenticated;

-- Separate household preference for newly frozen portions.
CREATE OR REPLACE FUNCTION public._guard_initial_freezing_preference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.kind <> 'freezer_layout' THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.households WHERE id=NEW.household_id FOR NO KEY UPDATE NOWAIT;
  IF EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=NEW.household_id
    AND i.kind='freezer_layout' AND i.data ? 'initialFreezing'
    AND jsonb_typeof(i.data->'initialFreezing') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'Invalid initial freezing preference' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(*) FROM public.household_items i WHERE i.household_id=NEW.household_id
    AND i.kind='freezer_layout' AND i.data->'initialFreezing'='true'::jsonb)>1 THEN
    RAISE EXCEPTION 'Only one initial freezing freezer is allowed' USING ERRCODE='PT409';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_initial_freezing_preference() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS freezer_initial_freezing_unique ON public.household_items;
CREATE CONSTRAINT TRIGGER freezer_initial_freezing_unique
AFTER INSERT OR UPDATE ON public.household_items DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.kind='freezer_layout')
EXECUTE FUNCTION public._guard_initial_freezing_preference();

COMMIT;
SELECT 'PASS: BUG-149 freezer compartment installed' AS result;
