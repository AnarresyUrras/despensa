-- Measured structured cooking: keep package counts and physical remainder consistent.
-- No data migration. Existing legacy (package-count) recipes and RPC contracts are unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public._measured_recipe_stock_plan(stock jsonb, required numeric)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  unit_text text := lower(btrim(stock->>'packUnit'));
  size numeric := public._recipe_package_amount(stock->'packSize',CASE WHEN unit_text='pieces' THEN 'stk' ELSE unit_text END,false);
  factor numeric := CASE WHEN unit_text IN ('kg','l') THEN 1000 ELSE 1 END;
  closed_count numeric;
  opened_count numeric;
  remainder numeric;
  need numeric := required;
  opened_new numeric;
  remaining_new numeric;
  closed_used numeric;
  estimated boolean := stock->'remainingEstimated'='true'::jsonb;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF size IS NULL OR required IS NULL OR required<=0 OR required>max_safe OR
     (unit_text IN ('pieces','stk','stück') AND required<>trunc(required)) OR
     jsonb_typeof(stock->'closed') IS DISTINCT FROM 'number' OR
     jsonb_typeof(stock->'opened') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
  closed_count := (stock->>'closed')::numeric;
  opened_count := (stock->>'opened')::numeric;
  IF closed_count<0 OR opened_count<0 OR closed_count<>trunc(closed_count) OR opened_count<>trunc(opened_count)
     OR (closed_count+opened_count)*size>max_safe THEN RETURN NULL; END IF;
  IF opened_count>0 THEN
    IF jsonb_typeof(stock->'openedRemaining')='number' THEN
      remainder := (stock->>'openedRemaining')::numeric*factor;
      IF remainder<0 OR remainder>opened_count*size OR
         (unit_text IN ('pieces','stk','stück') AND remainder<>trunc(remainder)) THEN RETURN NULL; END IF;
    END IF;
    -- The aggregate cannot tell us how many of several open packages are emptied.
    -- In these uncertain cases the only safe deduction is an exact number of
    -- independently known closed packages. Never change the existing remainder.
    IF estimated OR remainder IS NULL OR (opened_count>1 AND required<remainder) THEN
      IF mod(required,size)<>0 OR required/size>closed_count THEN RETURN NULL; END IF;
      RETURN jsonb_build_object('closed',closed_count-required/size,'opened',opened_count,
        'openedRemaining',stock->'openedRemaining','remainingEstimated',coalesce(estimated,false));
    END IF;
    IF required<remainder THEN
      RETURN jsonb_build_object('closed',closed_count,'opened',opened_count,
        'openedRemaining',(remainder-required)/factor,'remainingEstimated',false);
    END IF;
    need := required-remainder;
  END IF;
  IF need>closed_count*size THEN RETURN NULL; END IF;
  closed_used := ceil(need/size);
  remaining_new := closed_used*size-need;
  opened_new := CASE WHEN remaining_new>0 THEN 1 ELSE 0 END;
  RETURN jsonb_build_object('closed',closed_count-closed_used,'opened',opened_new,
    'openedRemaining',CASE WHEN opened_new=1 THEN remaining_new/factor ELSE NULL END,'remainingEstimated',false);
END;
$$;

CREATE FUNCTION public._measured_recipe_cooking_plan(hid uuid, meal jsonb, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  ing jsonb;
  candidate record;
  selected_id text;
  selected_plan jsonb;
  next_plan jsonb;
  matches integer;
  needed numeric;
  total_needed numeric;
  size numeric;
  physical_unit text;
  stock_unit text;
  allocations jsonb := '{}'::jsonb;
  review jsonb := '[]'::jsonb;
  name_key text;
  base numeric := 1;
  target numeric := 1;
  is_v2 boolean := public._storage_v2_write_authorized(hid);
BEGIN
  IF payload ? 'cookedServings' THEN
    base := public._inventory_number(meal->'recipeServings',9007199254740991,true);
    target := public._inventory_number(payload->'cookedServings',9007199254740991,true);
    IF base<=0 OR target<=0 OR meal->'recipeServings' IS DISTINCT FROM payload->'expectedRecipeServings'
       OR meal->'recipeIngredients' IS DISTINCT FROM payload->'expectedRecipeIngredients' THEN
      RAISE EXCEPTION 'Invalid cooking yield or recipe changed; review recipe' USING ERRCODE='22023';
    END IF;
  END IF;
  FOR ing IN SELECT value FROM jsonb_array_elements(meal->'recipeIngredients') LOOP
    name_key := public._recipe_match_name(ing->>'name');
    needed := public._recipe_package_amount(ing->'qty',ing->>'unit',true);
    physical_unit := public._recipe_package_unit(ing->>'unit');
    matches := 0;
    IF needed IS NOT NULL AND name_key<>'' AND physical_unit IS NOT NULL THEN
      needed := needed*target/base;
      FOR candidate IN SELECT i.id,s.data FROM public.household_items i
        CROSS JOIN LATERAL (SELECT public._cooking_stock_view(hid,i.data) AS data) s
        WHERE i.household_id=hid AND i.kind='stock' AND
          NOT EXISTS (SELECT 1 FROM public.household_items p WHERE is_v2 AND p.household_id=hid
            AND p.kind='product' AND p.id=i.data->>'productId' AND p.data->>'usage' IN ('readyMeal','other'))
          AND (
            ((coalesce(ing->>'stockId','')<>'' OR (is_v2 AND coalesce(ing->>'productId','')<>''))
              AND public._cooking_stock_matches(hid,ing,s.data))
            OR (coalesce(ing->>'stockId','')='' AND NOT (is_v2 AND coalesce(ing->>'productId','')<>'')
              AND public._recipe_match_name(s.data->>'name')=name_key)
            OR (NOT (is_v2 AND (coalesce(ing->>'productId','')<>'' OR coalesce(ing->>'stockId','')<>''))
              AND EXISTS(SELECT 1 FROM public.household_items m
                CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.data->'recipeIngredients')='array'
                  THEN m.data->'recipeIngredients' ELSE '[]'::jsonb END) r
                WHERE m.household_id=hid AND m.kind='meal' AND r->'reuseMapping'='true'::jsonb
                  AND (coalesce(r->>'stockId','')<>'' OR (is_v2 AND coalesce(r->>'productId','')<>''))
                  AND public._recipe_match_name(r->>'name')=name_key
                  AND public._cooking_stock_matches(hid,r,s.data))))
        ORDER BY i.id
      LOOP
        stock_unit := CASE WHEN candidate.data->>'packUnit'='pieces' THEN 'stk' ELSE candidate.data->>'packUnit' END;
        size := public._recipe_package_amount(candidate.data->'packSize',stock_unit,false);
        IF size IS NULL OR public._recipe_package_unit(stock_unit) IS DISTINCT FROM physical_unit THEN CONTINUE; END IF;
        total_needed := needed+coalesce((allocations->candidate.id->>'physical')::numeric,0);
        next_plan := public._measured_recipe_stock_plan(candidate.data,total_needed);
        IF next_plan IS NULL THEN CONTINUE; END IF;
        matches := matches+1;
        selected_id := candidate.id;
        selected_plan := jsonb_build_object('physical',total_needed,'unit',physical_unit,'qty',total_needed/size,'next',next_plan);
      END LOOP;
    END IF;
    IF matches=1 THEN allocations := allocations||jsonb_build_object(selected_id,selected_plan);
    ELSE review := review||jsonb_build_array(ing->>'name'); END IF;
  END LOOP;
  RETURN jsonb_build_object('allocations',allocations,'review',review);
END;
$$;
REVOKE ALL ON FUNCTION public._measured_recipe_stock_plan(jsonb,numeric),
  public._measured_recipe_cooking_plan(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Replace only the structured deduction block in the installed atomic workflow.
-- Preserve authorization, row serialization, stale recipe CAS, receipts, link
-- closure, all freezer behavior, and package-count legacy recipes.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure);
  before_text constant text := '      recipe_plan := public._recipe_whole_package_plan(hid,meal,payload);';
  after_text constant text := '      recipe_plan := public._measured_recipe_cooking_plan(hid,meal,payload);';
  old_qty constant text := 'taken := (recipe_entry.value #>> ''{}'')::numeric;';
  new_qty constant text := 'taken := (recipe_entry.value->>''qty'')::numeric;';
  old_update constant text := $old$        IF taken>closed_count THEN RAISE EXCEPTION 'Stock changed during cooking' USING ERRCODE='PT409'; END IF;
        stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count-taken));$old$;
  new_update constant text := $new$        stock := stock || (recipe_entry.value->'next');$new$;
  old_log constant text := $old$'Gekocht: '||coalesce(meal->>'name','')));
        used := used || jsonb_build_array(coalesce(public._cooking_stock_view(hid,stock)->>'name','')||' ×'||taken::text);$old$;
  new_log constant text := $new$'Gekocht: '||coalesce(meal->>'name','')||' ('||trim_scale((recipe_entry.value->>'physical')::numeric)::text||' '||(recipe_entry.value->>'unit')||')'));
        used := used || jsonb_build_array(coalesce(public._cooking_stock_view(hid,stock)->>'name','')||' '||trim_scale((recipe_entry.value->>'physical')::numeric)::text||' '||(recipe_entry.value->>'unit'));$new$;
  a text[];
  b text[];
  i integer;
BEGIN
  a := ARRAY[before_text,old_qty,old_update,old_log];
  b := ARRAY[after_text,new_qty,new_update,new_log];
  FOR i IN 1..array_length(a,1) LOOP
    IF length(definition)-length(replace(definition,a[i],''))<>length(a[i]) THEN
      RAISE EXCEPTION 'Unexpected atomic cooking definition at anchor %',i;
    END IF;
    definition:=replace(definition,a[i],b[i]);
  END LOOP;
  EXECUTE definition;
END;
$migration$;
COMMIT;
