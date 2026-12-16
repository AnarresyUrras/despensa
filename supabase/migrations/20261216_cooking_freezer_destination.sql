-- BUG-149: store newly frozen portions at the selected household freezer.
-- Deploy before the client. Existing RPCs and payloads remain compatible.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public._freezer_add_locations_at(meal jsonb, destination jsonb, m numeric, s numeric)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  locations jsonb := public._freezer_read_locations(meal);
  destination_key jsonb := public._freezer_location_key(destination);
  destination_idx integer;
  idx integer;
  entry jsonb;
BEGIN
  PERFORM public._inventory_number(to_jsonb(m),9007199254740991,true);
  PERFORM public._inventory_number(to_jsonb(s),9007199254740991,true);
  IF m+s=0 THEN RETURN public._freezer_pack_locations(meal,locations); END IF;
  FOR idx IN 0..jsonb_array_length(locations)-1 LOOP
    IF public._freezer_location_key(locations->idx)=destination_key THEN
      destination_idx := idx;
      EXIT;
    END IF;
  END LOOP;
  IF destination_idx IS NULL THEN
    locations := locations || jsonb_build_array(jsonb_build_object('location',destination->>'location',
      'box',destination->>'box','medium',m,'small',s));
  ELSE
    entry := locations->destination_idx;
    locations := jsonb_set(locations,ARRAY[destination_idx::text],jsonb_build_object('location',destination->>'location',
      'box',destination->>'box','medium',(entry->>'medium')::numeric+m,'small',(entry->>'small')::numeric+s));
  END IF;
  RETURN public._freezer_pack_locations(meal,locations);
END;
$$;

REVOKE ALL ON FUNCTION public._freezer_add_locations_at(jsonb,jsonb,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;

-- Extend the current atomic workflow rather than replacing unrelated changes.
DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  guard_anchor constant text := '    IF medium_added+small_added>0 THEN';
  guard_new constant text := $code$    IF payload ? 'freezerLayoutId' THEN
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
  add_anchor constant text := $code$      IF meal ? 'portionLocations' THEN
        meal := public._freezer_add_locations(meal,medium_added,small_added);$code$;
  add_new constant text := $code$      IF payload ? 'freezerLayoutId' THEN
        meal := public._freezer_add_locations_at(meal,destination,medium_added,small_added);
      ELSIF meal ? 'portionLocations' THEN
        meal := public._freezer_add_locations(meal,medium_added,small_added);$code$;
  log_anchor constant text := $code$'workflow:'||op_id::text||':'||log_index,meal,'freezer',medium_added+small_added,'in',CASE action_name$code$;
  log_new constant text := $code$'workflow:'||op_id::text||':'||log_index,
        CASE WHEN payload ? 'freezerLayoutId' THEN meal||destination ELSE meal END,
        'freezer',medium_added+small_added,'in',CASE action_name$code$;
  receipt_anchor constant text := '  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op_id;';
  receipt_new constant text := $code$  IF action_name IN ('complete_cooking','recook_meal') AND payload ? 'freezerLayoutId' THEN
    result_data := result_data || jsonb_build_object('freezerLayoutId',payload->'freezerLayoutId');
  END IF;
$code$;
BEGIN
  IF strpos(definition,guard_new)>0 AND strpos(definition,add_new)>0
     AND strpos(definition,log_new)>0 AND strpos(definition,receipt_new)>0 THEN RETURN; END IF;
  IF length(definition)-length(replace(definition,guard_anchor,''))<>length(guard_anchor)
     OR length(definition)-length(replace(definition,add_anchor,''))<>length(add_anchor)
     OR length(definition)-length(replace(definition,log_anchor,''))<>length(log_anchor)
     OR length(definition)-length(replace(definition,receipt_anchor,''))<>length(receipt_anchor)
     OR strpos(definition,guard_new)>0 OR strpos(definition,add_new)>0
     OR strpos(definition,log_new)>0 OR strpos(definition,receipt_new)>0 THEN
    RAISE EXCEPTION 'Unexpected inventory workflow version; inspect installed definition';
  END IF;
  definition := replace(definition,guard_anchor,guard_new||guard_anchor);
  definition := replace(definition,add_anchor,add_new);
  definition := replace(definition,log_anchor,log_new);
  EXECUTE replace(definition,receipt_anchor,receipt_new||receipt_anchor);
END;
$migration$;

-- New RPCs intentionally fail closed on databases without this migration.
CREATE OR REPLACE FUNCTION public.complete_cooking_with_destination(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_payload->'freezerLayoutId') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'A freezer destination is required' USING ERRCODE='22023';
  END IF;
  RETURN public._apply_inventory_workflow(p_household_id,p_operation_id,'complete_cooking',p_payload);
END;
$$;

CREATE OR REPLACE FUNCTION public.recook_meal_with_destination(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_payload->'freezerLayoutId') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'A freezer destination is required' USING ERRCODE='22023';
  END IF;
  RETURN public._apply_inventory_workflow(p_household_id,p_operation_id,'recook_meal',p_payload);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_cooking_with_destination(uuid,uuid,jsonb),public.recook_meal_with_destination(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_cooking_with_destination(uuid,uuid,jsonb),public.recook_meal_with_destination(uuid,uuid,jsonb) TO authenticated;
COMMIT;
SELECT 'PASS: BUG-149 freezer destination installed' AS result;
