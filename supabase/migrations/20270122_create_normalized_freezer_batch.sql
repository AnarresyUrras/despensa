-- Reuse the existing atomic cooking workflow through a guarded v2 entry point.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure);
  anchor constant text := $anchor$AND action_name NOT IN ('complete_cooking','recook_meal')) THEN$anchor$;
BEGIN
  IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
    RAISE EXCEPTION 'Expected normalized cooking allowlist was not found';
  END IF;
  EXECUTE replace(definition,anchor,
    $replacement$AND action_name NOT IN ('complete_cooking','recook_meal','create_cooked_meal')) THEN$replacement$);
END;
$migration$;

CREATE FUNCTION public.create_normalized_freezer_batch(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'create_normalized_freezer_batch';
  meal jsonb := p_payload->'meal';
  field_name text;
  attachment text;
  layout_name text;
  box text := meal->>'box';
  result jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['meal']<>'{}'::jsonb
    OR jsonb_typeof(meal) IS DISTINCT FROM 'object' OR octet_length(meal::text)>1048576
    OR meal-ARRAY['id','name','date','portions','small','location','box','category','photoPath','pdfPath','recipeUrl',
      'recipeText','ingredients','recipeServings','recipeSteps','recipeIngredients','freezerItemType']<>'{}'::jsonb
    OR meal->>'id' IS DISTINCT FROM p_operation_id::text
    OR jsonb_typeof(meal->'location') IS DISTINCT FROM 'string' OR length(meal->>'location')>300
    OR jsonb_typeof(meal->'box') IS DISTINCT FROM 'string' OR length(box)>1024
    OR jsonb_typeof(meal->'ingredients') IS DISTINCT FROM 'array'
    OR jsonb_typeof(meal->'portions') IS DISTINCT FROM 'number'
    OR coalesce(meal->'small','0'::jsonb) IS DISTINCT FROM '0'::jsonb
    OR coalesce(meal->>'freezerItemType','meal') NOT IN ('ingredient','meal') THEN
    RAISE EXCEPTION 'Invalid freezer batch' USING ERRCODE='22023';
  END IF;
  IF public._inventory_number(meal->'portions',9007199254740991,true)=0
    OR nullif(btrim(meal->>'name'),'') IS NULL OR length(meal->>'name')>300
    OR coalesce(meal->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'Invalid name, date or quantity' USING ERRCODE='22023';
  END IF;
  IF to_char((meal->>'date')::date,'YYYY-MM-DD')<>meal->>'date' THEN
    RAISE EXCEPTION 'Invalid freezer date' USING ERRCODE='22023';
  END IF;
  FOREACH field_name IN ARRAY ARRAY['id','name','category','recipeUrl','recipeText','photoPath','pdfPath','freezerItemType'] LOOP
    IF meal ? field_name AND jsonb_typeof(meal->field_name) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid freezer text field' USING ERRCODE='22023';
    END IF;
  END LOOP;
  FOREACH field_name IN ARRAY ARRAY['photoPath','pdfPath'] LOOP
    attachment := coalesce(meal->>field_name,'');
    IF attachment<>'' AND (left(attachment,length(p_household_id::text||'/recipes/'))<>p_household_id::text||'/recipes/'
      OR substring(attachment FROM length(p_household_id::text||'/recipes/')+1) !~
        CASE WHEN field_name='photoPath' THEN '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
          ELSE '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$' END) THEN
      RAISE EXCEPTION 'Invalid freezer attachment path' USING ERRCODE='22023';
    END IF;
  END LOOP;
  -- Skip volatile layout validation only on a retry of the original request.
  -- The reused workflow independently checks the exact request and actor on replay.
  IF NOT EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id) THEN
    IF box<>'' THEN
      SELECT i.data->>'name' INTO layout_name FROM public.household_items i
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
        WHERE i.household_id=p_household_id AND i.kind='freezer_layout' AND b->>'id'=box;
      IF NOT FOUND OR layout_name IS DISTINCT FROM meal->>'location' THEN
        RAISE EXCEPTION 'Freezer compartment changed' USING ERRCODE='PT409';
      END IF;
    ELSIF meal->>'location' NOT IN ('','Großer Gefrierschrank','Kleiner Gefrierschrank','Gefrierschrank') AND NOT EXISTS (
      SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='freezer_layout'
        AND data->>'name'=meal->>'location') THEN
      RAISE EXCEPTION 'Freezer location changed' USING ERRCODE='PT409';
    END IF;
  END IF;
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  result := public._apply_inventory_workflow(p_household_id,p_operation_id,'create_cooked_meal',
    p_payload||'{"_normalizedCooking":true}'::jsonb);
  result := jsonb_set(result,'{records}',(
    SELECT jsonb_agg(record ORDER BY first_index) FROM (
      SELECT record,min(position) AS first_index
      FROM jsonb_array_elements(result->'records') WITH ORDINALITY AS r(record,position) GROUP BY record
    ) AS unique_records
  ));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN result||jsonb_build_object('action',action_name,'mealId',p_operation_id);
END;
$$;
REVOKE ALL ON FUNCTION public.create_normalized_freezer_batch(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_normalized_freezer_batch(uuid,uuid,jsonb) TO authenticated;
COMMIT;
