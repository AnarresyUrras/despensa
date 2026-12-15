-- COOK-01: actual cooked yield is independent of the recipe and freezer quantities.
-- Apply before deploying the client. Existing RPCs and old clients remain compatible.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public._recipe_whole_package_plan(hid uuid, meal jsonb, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ing jsonb;
  candidate record;
  selected_id text;
  selected_qty numeric;
  matches integer;
  needed numeric;
  size numeric;
  qty numeric;
  closed numeric;
  allocations jsonb := '{}'::jsonb;
  review jsonb := '[]'::jsonb;
  name_key text;
  base numeric;
  target numeric;
BEGIN
  IF NOT (payload ? 'cookedServings') THEN
    RETURN public._recipe_whole_package_plan(hid,meal);
  END IF;
  base := public._inventory_number(meal->'recipeServings',9007199254740991,true);
  target := public._inventory_number(payload->'cookedServings',9007199254740991,true);
  IF base<=0 OR target<=0 OR meal->'recipeServings' IS DISTINCT FROM payload->'expectedRecipeServings'
     OR meal->'recipeIngredients' IS DISTINCT FROM payload->'expectedRecipeIngredients' THEN
    RAISE EXCEPTION 'Invalid cooking yield or recipe changed; review recipe' USING ERRCODE='22023';
  END IF;
  FOR ing IN SELECT value FROM jsonb_array_elements(meal->'recipeIngredients') LOOP
    name_key := public._recipe_match_name(ing->>'name');
    needed := public._recipe_package_amount(ing->'qty',ing->>'unit',true);
    matches := 0;
    IF needed IS NOT NULL AND name_key<>'' THEN
      FOR candidate IN SELECT i.id,i.data FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='stock' AND (
          (coalesce(ing->>'stockId','')<>'' AND public._recipe_matches_reference(ing,i.data)) OR
          (coalesce(ing->>'stockId','')='' AND public._recipe_match_name(i.data->>'name')=name_key) OR
          EXISTS(SELECT 1 FROM public.household_items m
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.data->'recipeIngredients')='array' THEN m.data->'recipeIngredients' ELSE '[]'::jsonb END) r
            WHERE m.household_id=hid AND m.kind='meal' AND r->'reuseMapping'='true'::jsonb
              AND coalesce(r->>'stockId','')<>'' AND public._recipe_match_name(r->>'name')=name_key
              AND public._recipe_matches_reference(r,i.data))) LOOP
        size := public._recipe_package_amount(candidate.data->'packSize',candidate.data->>'packUnit',false);
        IF size IS NULL OR public._recipe_package_unit(ing->>'unit') IS DISTINCT FROM public._recipe_package_unit(candidate.data->>'packUnit') THEN CONTINUE; END IF;
        IF jsonb_typeof(candidate.data->'closed') IS DISTINCT FROM 'number' THEN CONTINUE; END IF;
        closed := (candidate.data->>'closed')::numeric;
        IF closed<0 OR closed>9007199254740991 OR closed<>trunc(closed) OR mod(needed*target,size*base)<>0 THEN CONTINUE; END IF;
        qty := trunc((needed*target)/(size*base))+coalesce((allocations->>candidate.id)::numeric,0);
        IF qty<=0 OR qty>closed THEN CONTINUE; END IF;
        matches := matches+1;
        selected_id := candidate.id;
        selected_qty := qty;
      END LOOP;
    END IF;
    IF matches=1 THEN
      allocations := allocations || jsonb_build_object(selected_id,selected_qty);
    ELSE
      review := review || jsonb_build_array(ing->>'name');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('allocations',allocations,'review',review);
END;
$$;

REVOKE ALL ON FUNCTION public._recipe_whole_package_plan(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Modify only the reviewed anchors in the installed workflow to preserve unrelated changes.
DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  plan_anchor constant text := 'recipe_plan := public._recipe_whole_package_plan(hid,meal);';
  plan_new constant text := 'recipe_plan := public._recipe_whole_package_plan(hid,meal,payload);';
  guard_anchor constant text := '    IF medium_added+small_added>max_safe OR (action_name=''recook_meal'' AND medium_added+small_added=0) THEN';
  guard_new constant text := $code$    IF payload ? 'cookedServings' AND
       (action_name NOT IN ('complete_cooking','recook_meal') OR
        jsonb_typeof(meal->'recipeIngredients') IS DISTINCT FROM 'array' OR
        meal->'recipeIngredients'='[]'::jsonb) THEN
      RAISE EXCEPTION 'Cooking yield requires a structured recipe' USING ERRCODE='22023';
    END IF;
$code$;
  receipt_anchor constant text := '  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op_id;';
  receipt_new constant text := $code$  IF action_name IN ('complete_cooking','recook_meal') AND payload ? 'cookedServings' THEN
    result_data := result_data || jsonb_build_object('cookedServings',payload->'cookedServings');
  END IF;
$code$;
BEGIN
  IF strpos(definition,plan_new)>0 AND strpos(definition,guard_new)>0 AND strpos(definition,receipt_new)>0 THEN RETURN; END IF;
  IF length(definition)-length(replace(definition,plan_anchor,''))<>length(plan_anchor)
     OR length(definition)-length(replace(definition,guard_anchor,''))<>length(guard_anchor)
     OR length(definition)-length(replace(definition,receipt_anchor,''))<>length(receipt_anchor) THEN
    RAISE EXCEPTION 'Unexpected inventory workflow version; inspect installed definition';
  END IF;
  definition := replace(definition,plan_anchor,plan_new);
  definition := replace(definition,guard_anchor,guard_new||guard_anchor);
  EXECUTE replace(definition,receipt_anchor,receipt_new||receipt_anchor);
END;
$migration$;

-- New RPC entry points fail closed if the migration has not been installed.
CREATE OR REPLACE FUNCTION public.complete_cooking_with_yield(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'complete_cooking',$3);
$$;
CREATE OR REPLACE FUNCTION public.recook_meal_with_yield(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'recook_meal',$3);
$$;
REVOKE ALL ON FUNCTION public.complete_cooking_with_yield(uuid,uuid,jsonb),public.recook_meal_with_yield(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_cooking_with_yield(uuid,uuid,jsonb),public.recook_meal_with_yield(uuid,uuid,jsonb) TO authenticated;
COMMIT;
SELECT 'PASS: COOK-01 actual cooking yield installed' AS result;
