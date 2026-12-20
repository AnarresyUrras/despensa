-- BUG-143: cooking explicitly opts in to v2 without activating any household.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Resolve product metadata for matching and logging, never for persistence.
CREATE FUNCTION public._cooking_stock_view(hid uuid, stock jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  product jsonb;
  resolved jsonb;
BEGIN
  IF NOT public._storage_v2_write_authorized(hid) THEN RETURN stock; END IF;
  SELECT data INTO STRICT product FROM public.household_items
    WHERE household_id=hid AND kind='product' AND id=stock->>'productId';
  resolved := public._storage_v2_consumption_view(hid,stock);
  RETURN resolved || jsonb_build_object('ean', product->'ean',
    'packSize',product->'packSize','packUnit',product->'packUnit');
END;
$$;
REVOKE ALL ON FUNCTION public._cooking_stock_view(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public._cooking_stock_matches(hid uuid, ingredient jsonb, stock jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT public._storage_v2_write_authorized(hid) THEN
    RETURN public._recipe_matches_reference(ingredient,stock);
  END IF;
  IF coalesce(ingredient->>'productId','')<>'' THEN
    RETURN ingredient->>'productId'=stock->>'productId'
      AND (coalesce(ingredient->>'stockId','')='' OR ingredient->>'stockId'=stock->>'id')
      AND NOT (coalesce(ingredient->>'productEan','')<>'' AND coalesce(stock->>'ean','')<>''
        AND ingredient->>'productEan'<>stock->>'ean');
  END IF;
  RETURN public._recipe_matches_reference(ingredient,stock);
END;
$$;
REVOKE ALL ON FUNCTION public._cooking_stock_matches(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Patch only known installed branches, as earlier cooking migrations do.
-- Fail closed if the deployment does not contain the expected definitions.
DO $migration$
DECLARE
  target regprocedure;
  definition text;
  i int;
  old text[];
  new text[];
BEGIN
  old := ARRAY[
    'FOR candidate IN SELECT i.id,i.data FROM public.household_items i',
    $a$(coalesce(ing->>'stockId','')<>'' AND public._recipe_matches_reference(ing,i.data)) OR
          (coalesce(ing->>'stockId','')='' AND public._recipe_match_name(i.data->>'name')=name_key) OR
          EXISTS($a$,
    $a$AND coalesce(r->>'stockId','')<>'' AND public._recipe_match_name(r->>'name')=name_key
              AND public._recipe_matches_reference(r,i.data))) LOOP$a$
  ];
  new := ARRAY[
    'FOR candidate IN SELECT i.id, s.data FROM public.household_items i
        CROSS JOIN LATERAL (SELECT public._cooking_stock_view(hid,i.data) AS data) s',
    $b$((coalesce(ing->>'stockId','')<>'' OR (public._storage_v2_write_authorized(hid) AND coalesce(ing->>'productId','')<>''))
            AND public._cooking_stock_matches(hid,ing,s.data)) OR
          (coalesce(ing->>'stockId','')='' AND NOT (public._storage_v2_write_authorized(hid) AND coalesce(ing->>'productId','')<>'')
            AND public._recipe_match_name(s.data->>'name')=name_key) OR
          (NOT (public._storage_v2_write_authorized(hid) AND
              (coalesce(ing->>'productId','')<>'' OR coalesce(ing->>'stockId','')<>''))
            AND EXISTS($b$,
    $b$AND (coalesce(r->>'stockId','')<>'' OR (public._storage_v2_write_authorized(hid) AND coalesce(r->>'productId','')<>''))
              AND public._recipe_match_name(r->>'name')=name_key
              AND public._cooking_stock_matches(hid,r,s.data)))) LOOP$b$
  ];
  FOREACH target IN ARRAY ARRAY['public._recipe_whole_package_plan(uuid,jsonb)'::regprocedure,
                              'public._recipe_whole_package_plan(uuid,jsonb,jsonb)'::regprocedure] LOOP
    definition := pg_get_functiondef(target);
    FOR i IN 1..array_length(old,1) LOOP
      IF length(definition)-length(replace(definition,old[i],''))<>length(old[i]) THEN
        RAISE EXCEPTION 'Unexpected cooking planner definition: %',target;
      END IF;
      definition := replace(definition,old[i],new[i]);
    END LOOP;
    EXECUTE definition;
  END LOOP;

  definition := pg_get_functiondef('public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure);
  old := ARRAY[
    $a$  request_data := jsonb_build_object('action',action_name,'payload',payload);$a$,
    $a$'workflow:'||op_id::text||':'||log_index,stock,'stock',taken,'out','Gekocht: '$a$,
    $a$used := used || jsonb_build_array(coalesce(stock->>'name','')$a$,
    $a$coalesce(stock->>'name',''),'qty',required-taken$a$
  ];
  new := ARRAY[
    $b$  IF (payload ? '_normalizedCooking') IS DISTINCT FROM public._storage_v2_write_authorized(hid)
    OR (payload ? '_normalizedCooking' AND action_name NOT IN ('complete_cooking','recook_meal')) THEN
    RAISE EXCEPTION 'Cooking storage format changed' USING ERRCODE='PT426';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',payload);$b$,
    $b$'workflow:'||op_id::text||':'||log_index,public._cooking_stock_view(hid,stock),'stock',taken,'out','Gekocht: '$b$,
    $b$used := used || jsonb_build_array(coalesce(public._cooking_stock_view(hid,stock)->>'name','')$b$,
    $b$coalesce(public._cooking_stock_view(hid,stock)->>'name',''),'qty',required-taken$b$
  ];
  FOR i IN 1..array_length(old,1) LOOP
    IF length(definition)-length(replace(definition,old[i],''))<>length(old[i]) * (CASE WHEN i IN (2,3) THEN 2 ELSE 1 END) THEN
      RAISE EXCEPTION 'Unexpected inventory cooking definition (anchor %)',i;
    END IF;
    definition := replace(definition,old[i],new[i]);
  END LOOP;
  -- The legacy recipe shape counts packages, not physical quantities.
  -- Resolve v2 identity in that branch too, preferring the exact placement.
  old := ARRAY[$a$          (i.id=ingredient->>'stockId' OR (btrim(coalesce(ingredient->>'name',''))<>'' AND
            lower(btrim(i.data->>'name'))=lower(btrim(ingredient->>'name'))))$a$];
  new := ARRAY[$b$          (CASE WHEN public._storage_v2_write_authorized(hid) AND
              (coalesce(ingredient->>'productId','')<>'' OR coalesce(ingredient->>'stockId','')<>'')
            THEN public._cooking_stock_matches(hid,ingredient,public._cooking_stock_view(hid,i.data))
              AND (coalesce(ingredient->>'stockId','')<>'' OR NOT EXISTS (
                SELECT 1 FROM public.household_items other
                WHERE other.household_id=hid AND other.kind='stock' AND other.id<>i.id
                  AND other.data->>'productId'=ingredient->>'productId'))
            ELSE i.id=ingredient->>'stockId' OR (btrim(coalesce(ingredient->>'name',''))<>'' AND
              lower(btrim(public._cooking_stock_view(hid,i.data)->>'name'))=lower(btrim(ingredient->>'name')))
            END)$b$];
  IF length(definition)-length(replace(definition,old[1],''))<>length(old[1]) THEN
    RAISE EXCEPTION 'Unexpected legacy ingredient matching definition';
  END IF;
  EXECUTE replace(definition,old[1],new[1]);
END;
$migration$;

CREATE FUNCTION public._run_normalized_cooking(hid uuid, op uuid, action_name text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  result jsonb;
BEGIN
  IF actor IS NULL OR hid IS NULL OR op IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=hid AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=hid AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR payload - ARRAY[
     'cook','mealId','medium','small','cookedServings','expectedRecipeServings',
     'expectedRecipeIngredients','freezerLayoutId','freezerBoxId'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid normalized cooking payload' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.households WHERE id=hid FOR NO KEY UPDATE;
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES (hid,pg_current_xact_id());
  result := public._apply_inventory_workflow(hid,op,action_name,payload || '{"_normalizedCooking":true}'::jsonb);
  -- A legacy recipe can reference the same placement more than once.
  -- Reconcile that placement once while retaining each distinct movement.
  result := jsonb_set(result,'{records}',(
    SELECT jsonb_agg(record ORDER BY first_index) FROM (
      SELECT record,min(position) AS first_index
      FROM jsonb_array_elements(result->'records') WITH ORDINALITY AS r(record,position)
      GROUP BY record
    ) AS unique_records
  ));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  RETURN result || jsonb_build_object('action',CASE action_name
    WHEN 'complete_cooking' THEN 'complete_normalized_cooking' ELSE 'recook_normalized_meal' END);
END;
$$;
REVOKE ALL ON FUNCTION public._run_normalized_cooking(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.complete_normalized_cooking(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public._run_normalized_cooking($1,$2,'complete_cooking',$3)
$$;
CREATE FUNCTION public.recook_normalized_meal(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public._run_normalized_cooking($1,$2,'recook_meal',$3)
$$;
REVOKE ALL ON FUNCTION public.complete_normalized_cooking(uuid,uuid,jsonb),public.recook_normalized_meal(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_normalized_cooking(uuid,uuid,jsonb),public.recook_normalized_meal(uuid,uuid,jsonb)
  TO authenticated;
COMMIT;
