-- Additive linked recipe shopping intents. Existing source-less rows remain untouched.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public._linked_recipe_shopping_scope(hid uuid, scope jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  k text;
  current_rows jsonb;
BEGIN
  IF jsonb_typeof(scope) IS DISTINCT FROM 'object' OR scope-ARRAY['meal','stock','product','cook','shopping']<>'{}'::jsonb
    OR NOT scope ?& ARRAY['meal','stock','product','cook','shopping'] THEN
    RAISE EXCEPTION 'Invalid shopping calculation snapshot' USING ERRCODE='22023';
  END IF;
  FOREACH k IN ARRAY ARRAY['meal','stock','product','cook','shopping'] LOOP
    SELECT coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb)
      INTO current_rows FROM public.household_items WHERE household_id=hid AND kind=k;
    IF current_rows IS DISTINCT FROM scope->k THEN
      RAISE EXCEPTION 'Shopping calculation changed; refresh recipe and stock' USING ERRCODE='PT409';
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION public._validate_recipe_shopping_intents(value jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  item jsonb;
  ids text[] := ARRAY[]::text[];
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'array' OR jsonb_array_length(value)>100 THEN
    RAISE EXCEPTION 'Invalid recipe shopping intents' USING ERRCODE='22023';
  END IF;
  FOR item IN SELECT jsonb_array_elements(value) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT item ?& ARRAY['id','targetServings']
      OR item-ARRAY['id','targetServings','omit']<>'{}'::jsonb
      OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string' OR length(item->>'id')>300
      OR (item->>'id'<>'recommendation' AND NOT starts_with(item->>'id','cook:'))
      OR item->>'id'=ANY(ids)
      OR (item->'targetServings'<>'null'::jsonb AND public._inventory_number(item->'targetServings',9007199254740991,true)<1)
      OR (item ? 'omit' AND (jsonb_typeof(item->'omit') IS DISTINCT FROM 'array'
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(item->'omit') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string'))) THEN
      RAISE EXCEPTION 'Invalid recipe shopping intent' USING ERRCODE='22023';
    END IF;
    ids:=array_append(ids,item->>'id');
  END LOOP;
END $$;

CREATE FUNCTION public._apply_linked_recipe_shopping(hid uuid, modifications jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  entry jsonb; current_row jsonb; current_kind text; next_row jsonb; link jsonb;
  row_id text; identity jsonb; meal jsonb; ingredient jsonb; intent jsonb; ordinal bigint;
  records jsonb := '[]'::jsonb; required numeric; base numeric; target numeric;
  prefix constant text := 'physical-manual:linked:';
BEGIN
  IF jsonb_typeof(modifications) IS DISTINCT FROM 'array' OR jsonb_array_length(modifications)>1000 THEN
    RAISE EXCEPTION 'Invalid linked shopping changes' USING ERRCODE='22023';
  END IF;
  FOR entry IN SELECT jsonb_array_elements(modifications) LOOP
    row_id:=entry->>'id'; next_row:=entry->'next';
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry-ARRAY['id','expected','next']<>'{}'::jsonb
      OR NOT entry ?& ARRAY['id','expected','next'] OR NOT starts_with(row_id,prefix) OR length(row_id)>1024
      OR jsonb_typeof(entry->'expected') NOT IN ('null','object') OR jsonb_typeof(next_row) NOT IN ('null','object')
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(records) x WHERE x->>'id'=row_id) THEN
      RAISE EXCEPTION 'Invalid linked shopping change' USING ERRCODE='22023';
    END IF;
    identity:=substr(row_id,length(prefix)+1)::jsonb;
    IF jsonb_typeof(identity) IS DISTINCT FROM 'array' OR jsonb_array_length(identity)<>3
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(identity) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string') THEN
      RAISE EXCEPTION 'Invalid linked shopping identity' USING ERRCODE='22023';
    END IF;
    SELECT data,kind INTO current_row,current_kind FROM public.household_items WHERE household_id=hid AND id=row_id FOR UPDATE;
    IF FOUND THEN
      IF current_kind<>'shopping' OR current_row IS DISTINCT FROM entry->'expected' OR current_row->'done' IS DISTINCT FROM 'false'::jsonb
       OR current_row->'recipeLink' IS NULL OR current_row->'recipeLink'->>'recipeId' IS DISTINCT FROM identity->>0
       OR current_row->'recipeLink'->>'sourceId' IS DISTINCT FROM identity->>1
       OR current_row->'recipeLink'->>'ingredientId' IS DISTINCT FROM identity->>2 THEN
       RAISE EXCEPTION 'Linked shopping row changed' USING ERRCODE='PT409';
      END IF;
    ELSIF entry->'expected' IS DISTINCT FROM 'null'::jsonb THEN
      RAISE EXCEPTION 'Linked shopping row disappeared' USING ERRCODE='PT409';
    END IF;
    IF next_row='null'::jsonb THEN
      IF current_row IS NULL THEN RAISE EXCEPTION 'Missing linked shopping row' USING ERRCODE='PT409'; END IF;
      DELETE FROM public.household_items WHERE household_id=hid AND id=row_id;
    ELSE
      link:=next_row->'recipeLink';
      IF next_row-ARRAY['id','name','qty','unit','done','recipeLink']<>'{}'::jsonb
        OR next_row->>'id' IS DISTINCT FROM row_id OR next_row->'done' IS DISTINCT FROM 'false'::jsonb
        OR jsonb_typeof(link) IS DISTINCT FROM 'object' OR link-ARRAY['recipeId','sourceId','ingredientId','targetServings','recipeName']<>'{}'::jsonb
        OR link->>'recipeId' IS DISTINCT FROM identity->>0 OR link->>'sourceId' IS DISTINCT FROM identity->>1
        OR link->>'ingredientId' IS DISTINCT FROM identity->>2
        OR jsonb_typeof(next_row->'name') IS DISTINCT FROM 'string' OR nullif(btrim(next_row->>'name'),'') IS NULL OR length(next_row->>'name')>400
        OR coalesce(next_row->>'unit','') NOT IN ('g','ml','Stk')
        OR public._inventory_number(next_row->'qty',9007199254740991,false)<=0 THEN
        RAISE EXCEPTION 'Invalid linked shopping row' USING ERRCODE='22023';
      END IF;
      SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND kind='meal' AND id=link->>'recipeId';
      IF NOT FOUND THEN RAISE EXCEPTION 'Linked recipe missing' USING ERRCODE='PT409'; END IF;
      SELECT value INTO intent FROM jsonb_array_elements(coalesce(meal->'shoppingIntents','[]'::jsonb)) WHERE value->>'id'=link->>'sourceId';
      IF NOT FOUND OR link->>'recipeName' IS DISTINCT FROM meal->>'name'
        OR link->'targetServings' IS DISTINCT FROM coalesce(nullif(intent->'targetServings','null'::jsonb),meal->'recipeServings','null'::jsonb) THEN
        RAISE EXCEPTION 'Shopping intent changed' USING ERRCODE='PT409';
      END IF;
      SELECT value, ordinality INTO ingredient,ordinal FROM jsonb_array_elements(coalesce(meal->'recipeIngredients','[]'::jsonb)) WITH ORDINALITY
        WHERE coalesce(value->>'shoppingIngredientId','legacy:'||(ordinality-1)::text)=link->>'ingredientId';
      IF NOT FOUND OR next_row->>'name' IS DISTINCT FROM btrim(ingredient->>'name')
        OR public._recipe_package_unit(ingredient->>'unit') IS DISTINCT FROM next_row->>'unit' THEN
        RAISE EXCEPTION 'Linked ingredient changed' USING ERRCODE='PT409';
      END IF;
      required:=public._recipe_package_amount(ingredient->'qty',ingredient->>'unit',true);
      base:=nullif(meal->>'recipeServings','')::numeric;
      target:=nullif(intent->>'targetServings','')::numeric;
      IF target IS NOT NULL THEN
        IF base IS NULL OR base<=0 THEN RAISE EXCEPTION 'Unknown recipe yield' USING ERRCODE='22023'; END IF;
        required:=required*target/base;
      END IF;
      IF required IS NULL OR (next_row->>'qty')::numeric>required+0.00000001 THEN
        RAISE EXCEPTION 'Linked shopping quantity exceeds recipe requirement' USING ERRCODE='22023';
      END IF;
      INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,row_id,'shopping',next_row)
      ON CONFLICT(household_id,id) DO UPDATE SET data=EXCLUDED.data;
    END IF;
    records:=records||jsonb_build_array(jsonb_build_object('id',row_id,'kind','shopping'));
  END LOOP;
  IF EXISTS(
    SELECT 1 FROM public.household_items shopping
    WHERE shopping.household_id=hid AND shopping.kind='shopping' AND starts_with(shopping.id,prefix)
      AND NOT EXISTS (
        SELECT 1 FROM public.household_items m
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(m.data->'shoppingIntents','[]'::jsonb)) AS sr(source_value)
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(m.data->'recipeIngredients','[]'::jsonb)) WITH ORDINALITY AS ing(value,ord)
        WHERE m.household_id=hid AND m.kind='meal' AND m.id=shopping.data->'recipeLink'->>'recipeId'
          AND sr.source_value->>'id'=shopping.data->'recipeLink'->>'sourceId'
          AND coalesce(ing.value->>'shoppingIngredientId','legacy:'||(ing.ord-1)::text)=shopping.data->'recipeLink'->>'ingredientId'
          AND btrim(ing.value->>'name')=shopping.data->>'name'
          AND public._recipe_package_unit(ing.value->>'unit')=shopping.data->>'unit'
          AND shopping.data->'recipeLink'->'targetServings'=coalesce(nullif(sr.source_value->'targetServings','null'::jsonb),m.data->'recipeServings','null'::jsonb)
      )
  ) THEN RAISE EXCEPTION 'A linked ingredient would become orphaned' USING ERRCODE='PT409'; END IF;
  RETURN records;
END $$;

REVOKE ALL ON FUNCTION public._linked_recipe_shopping_scope(uuid,jsonb),
  public._validate_recipe_shopping_intents(jsonb),public._apply_linked_recipe_shopping(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public._validate_structured_recipe_details(details jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  servings numeric;
  entry jsonb;
  quantity_type text;
BEGIN
  IF details ? 'recipeServings' AND details->'recipeServings' <> 'null'::jsonb THEN
    IF jsonb_typeof(details->'recipeServings') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid recipe servings' USING ERRCODE = '22023';
    END IF;
    servings := (details->>'recipeServings')::numeric;
    IF servings < 1 OR servings > 9007199254740991 OR trunc(servings) <> servings THEN
      RAISE EXCEPTION 'Invalid recipe servings' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF details ? 'recipeSteps' THEN
    IF jsonb_typeof(details->'recipeSteps') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid recipe steps' USING ERRCODE = '22023';
    END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(details->'recipeSteps') LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'string' OR entry#>>'{}' !~ '[^[:space:]]' THEN
        RAISE EXCEPTION 'Invalid recipe step' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  IF details ? 'recipeIngredients' THEN
    IF jsonb_typeof(details->'recipeIngredients') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid recipe ingredients' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(details->'recipeIngredients') x WHERE x ? 'shoppingIngredientId'
      GROUP BY x->>'shoppingIngredientId' HAVING count(*)>1) THEN
      RAISE EXCEPTION 'Duplicate recipe ingredient identity' USING ERRCODE='22023';
    END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(details->'recipeIngredients') LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
         OR NOT (entry ?& ARRAY['name','qty','unit'])
         OR entry - ARRAY['name','qty','unit','stockId','productEan','catalogProductId','reuseMapping','shoppingIngredientId'] <> '{}'::jsonb
         OR (entry ? 'shoppingIngredientId' AND (jsonb_typeof(entry->'shoppingIngredientId') IS DISTINCT FROM 'string' OR entry->>'shoppingIngredientId' !~ '^(legacy:[0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'))
         OR jsonb_typeof(entry->'name') IS DISTINCT FROM 'string'
         OR entry->>'name' !~ '[^[:space:]]'
         OR jsonb_typeof(entry->'unit') IS DISTINCT FROM 'string'
         OR (entry ? 'stockId' AND (jsonb_typeof(entry->'stockId') IS DISTINCT FROM 'string'
           OR entry->>'stockId' !~ '[^[:space:]]' OR length(entry->>'stockId') > 200))
         OR (entry ? 'productEan' AND (NOT (entry ? 'stockId') OR jsonb_typeof(entry->'productEan') IS DISTINCT FROM 'string' OR entry->>'productEan' !~ '[^[:space:]]' OR length(entry->>'productEan') > 200))
         OR (entry ? 'catalogProductId' AND (NOT (entry ? 'stockId') OR jsonb_typeof(entry->'catalogProductId') IS DISTINCT FROM 'string' OR entry->>'catalogProductId' !~ '[^[:space:]]' OR length(entry->>'catalogProductId') > 200))
         OR (entry ? 'reuseMapping' AND (NOT (entry ? 'stockId') OR jsonb_typeof(entry->'reuseMapping') IS DISTINCT FROM 'boolean')) THEN
        RAISE EXCEPTION 'Invalid recipe ingredient' USING ERRCODE = '22023';
      END IF;
      quantity_type := jsonb_typeof(entry->'qty');
      IF quantity_type = 'number' THEN
        IF (entry->>'qty')::numeric <= 0 OR (entry->>'qty')::numeric > 1.7976931348623157e308::numeric THEN
          RAISE EXCEPTION 'Invalid recipe ingredient quantity' USING ERRCODE = '22023';
        END IF;
      ELSIF quantity_type = 'string' THEN
        IF entry->>'qty' !~ '[^[:space:]]' THEN
          RAISE EXCEPTION 'Invalid recipe ingredient quantity' USING ERRCODE = '22023';
        END IF;
      ELSIF quantity_type IS DISTINCT FROM 'null' THEN
        RAISE EXCEPTION 'Invalid recipe ingredient quantity' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_structured_recipe_details(jsonb) FROM PUBLIC, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION public.add_normalized_recipe_shortages(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'add_normalized_recipe_shortages';
  prefix constant text := 'physical-manual:';
  entries jsonb := p_payload->'entries';
  entry jsonb;
  entry_id text;
  requested_name text;
  requested_unit text;
  entry_key jsonb;
  current_row jsonb;
  current_kind text;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  records jsonb := '[]'::jsonb;
  receipt jsonb;
  linked jsonb := p_payload->'linked';
  recipe_entry jsonb;
  recipe_data jsonb;
  rid text;
BEGIN
  IF actor IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE = 'PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF p_payload ? 'linked' THEN
    IF p_payload-'linked'<>'{}'::jsonb OR jsonb_typeof(linked) IS DISTINCT FROM 'object'
      OR linked-ARRAY['recipes','scope','shopping']<>'{}'::jsonb
      OR NOT linked ?& ARRAY['recipes','scope','shopping'] OR jsonb_typeof(linked->'recipes') IS DISTINCT FROM 'array'
      OR jsonb_array_length(linked->'recipes') NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'Invalid linked shopping request' USING ERRCODE='22023';
    END IF;
    request_data:=jsonb_build_object('action',action_name,'payload',p_payload);
    SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
    IF FOUND THEN
      IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
        RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
      END IF;
      RETURN prior.result||'{"replayed":true}'::jsonb;
    END IF;
    PERFORM public._linked_recipe_shopping_scope(p_household_id,linked->'scope');
    INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id) VALUES(p_household_id,pg_current_xact_id());
    INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
    FOR recipe_entry IN SELECT jsonb_array_elements(linked->'recipes') LOOP
      rid:=recipe_entry->>'id';
      IF recipe_entry-ARRAY['id','expected','intents','ingredients']<>'{}'::jsonb OR NOT recipe_entry ?& ARRAY['id','expected','intents','ingredients']
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(records) x WHERE x->>'id'=rid) THEN
        RAISE EXCEPTION 'Invalid linked recipe source' USING ERRCODE='22023';
      END IF;
      SELECT data INTO recipe_data FROM public.household_items WHERE household_id=p_household_id AND id=rid AND kind='meal' FOR UPDATE;
      IF NOT FOUND OR recipe_data IS DISTINCT FROM recipe_entry->'expected' OR recipe_data->>'freezerItemType'='ingredient' THEN
        RAISE EXCEPTION 'Recipe changed' USING ERRCODE='PT409';
      END IF;
      PERFORM public._validate_recipe_shopping_intents(recipe_entry->'intents');
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(recipe_entry->'intents') intent
        WHERE starts_with(intent->>'id','cook:') AND NOT EXISTS(
          SELECT 1 FROM public.household_items c WHERE c.household_id=p_household_id AND c.kind='cook'
            AND c.data->>'mealId'=rid AND 'cook:'||coalesce(c.data->>'instanceId',c.id)=intent->>'id')) THEN
        RAISE EXCEPTION 'Cooking source is no longer active' USING ERRCODE='PT409';
      END IF;
      IF jsonb_typeof(recipe_entry->'ingredients') IS DISTINCT FROM 'array'
        OR (SELECT coalesce(jsonb_agg(x-'shoppingIngredientId' ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(recipe_entry->'ingredients') WITH ORDINALITY t(x,ord))
          IS DISTINCT FROM (SELECT coalesce(jsonb_agg(x-'shoppingIngredientId' ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(coalesce(recipe_data->'recipeIngredients','[]'::jsonb)) WITH ORDINALITY t(x,ord))
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(recipe_entry->'ingredients') WITH ORDINALITY t(x,ord)
          WHERE x->>'shoppingIngredientId' IS DISTINCT FROM coalesce(recipe_data->'recipeIngredients'->(ord::integer-1)->>'shoppingIngredientId','legacy:'||(ord-1)::text)) THEN
        RAISE EXCEPTION 'Ingredient identity changed during shopping activation' USING ERRCODE='PT409';
      END IF;
      UPDATE public.household_items SET data=data||jsonb_build_object('shoppingIntents',recipe_entry->'intents','recipeIngredients',recipe_entry->'ingredients')
        WHERE household_id=p_household_id AND id=rid AND kind='meal';
      records:=records||jsonb_build_array(jsonb_build_object('id',rid,'kind','meal'));
    END LOOP;
    records:=records||public._apply_linked_recipe_shopping(p_household_id,linked->'shopping');
    receipt:=jsonb_build_object('action',action_name,'replayed',false,'records',records);
    SET CONSTRAINTS ALL IMMEDIATE;
    UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
    RETURN receipt;
  END IF;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-'entries'<>'{}'::jsonb
    OR jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid recipe shortage update' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(entries) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid shortage entry count' USING ERRCODE = '22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE = '22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  FOR entry IN SELECT value FROM jsonb_array_elements(entries) LOOP
    entry_id := entry->>'id';
    requested_name := entry->>'name';
    requested_unit := entry->>'unit';
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
      OR entry - ARRAY['id','name','unit','qty','expected'] <> '{}'::jsonb
      OR jsonb_typeof(entry->'id') IS DISTINCT FROM 'string'
      OR NOT starts_with(entry_id,prefix) OR length(entry_id)>1024
      OR jsonb_typeof(entry->'name') IS DISTINCT FROM 'string'
      OR nullif(btrim(requested_name),'') IS NULL OR length(requested_name)>400
      OR jsonb_typeof(entry->'unit') IS DISTINCT FROM 'string' OR requested_unit NOT IN ('g','ml','Stk')
      OR NOT entry ? 'expected' OR jsonb_typeof(entry->'expected') NOT IN ('null','object')
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(records) r WHERE r->>'id'=entry_id) THEN
      RAISE EXCEPTION 'Invalid manual recipe shortage entry' USING ERRCODE = '22023';
    END IF;
    entry_key := substr(entry_id,length(prefix)+1)::jsonb;
    IF jsonb_typeof(entry_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid manual recipe shortage identity' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(entry_key)<>2 OR jsonb_typeof(entry_key->0) IS DISTINCT FROM 'string'
      OR entry_key->>0 IS DISTINCT FROM
        normalize(lower(btrim(regexp_replace(requested_name,'[[:space:]]+',' ','g'))),NFC)
      OR entry_key->>1 IS DISTINCT FROM requested_unit
      OR public._inventory_number(entry->'qty',9007199254740991,false)<=0 THEN
      RAISE EXCEPTION 'Invalid shortage identity or quantity' USING ERRCODE = '22023';
    END IF;

    SELECT data,kind INTO current_row,current_kind FROM public.household_items
      WHERE household_id=p_household_id AND id=entry_id FOR UPDATE;
    IF FOUND THEN
      IF current_kind<>'shopping' OR current_row IS DISTINCT FROM entry->'expected'
        OR current_row->'done' IS DISTINCT FROM 'false'::jsonb
        OR coalesce(current_row->'auto','false'::jsonb)<>'false'::jsonb
        OR current_row->>'stockId' IS NOT NULL OR current_row->>'productId' IS NOT NULL
        OR current_row->>'name' IS DISTINCT FROM requested_name
        OR current_row->>'unit' IS DISTINCT FROM requested_unit THEN
        RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE = 'PT409';
      END IF;
      UPDATE public.household_items SET data=jsonb_set(data,'{qty}',entry->'qty')
        WHERE household_id=p_household_id AND id=entry_id;
    ELSE
      IF entry->'expected' IS DISTINCT FROM 'null'::jsonb THEN
        RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE = 'PT409';
      END IF;
      INSERT INTO public.household_items(household_id,id,kind,data)
        VALUES(p_household_id,entry_id,'shopping',
          (entry-'expected') || '{"done":false}'::jsonb);
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',entry_id,'kind','shopping'));
  END LOOP;

  receipt := jsonb_build_object('action',action_name,'replayed',false,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.add_normalized_recipe_shortages(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_normalized_recipe_shortages(uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.mutate_normalized_recipe(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'mutate_normalized_recipe';
  recipe_id text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  changes jsonb := p_payload->'changes';
  current_recipe jsonb;
  next_recipe jsonb;
  field_name text;
  attachment text;
  ingredient jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
  linked jsonb := p_payload->'linkedShopping';
  linked_records jsonb := '[]'::jsonb;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR NOT p_payload ?& ARRAY['id','expected','changes']
    OR p_payload-ARRAY['id','expected','changes','linkedShopping']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(recipe_id),'') IS NULL
    OR (expected<>'null'::jsonb AND (jsonb_typeof(expected) IS DISTINCT FROM 'object'
      OR expected->>'id' IS DISTINCT FROM recipe_id))
    OR (changes<>'null'::jsonb AND (jsonb_typeof(changes) IS DISTINCT FROM 'object'
      OR changes='{}'::jsonb
      OR changes-ARRAY['name','category','recipeUrl','recipeText','photoPath','pdfPath','ingredients',
        'recipeServings','recipeSteps','recipeIngredients']<>'{}'::jsonb))
    OR (expected='null'::jsonb AND (changes='null'::jsonb OR NOT (changes ?& ARRAY['name','ingredients'])
      OR recipe_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
    RAISE EXCEPTION 'Invalid recipe mutation' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO current_recipe FROM public.household_items
    WHERE household_id=p_household_id AND id=recipe_id AND kind='meal' FOR UPDATE;
  IF expected='null'::jsonb THEN
    IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND id=recipe_id) THEN
      RAISE EXCEPTION 'Recipe already exists' USING ERRCODE='PT409';
    END IF;
  ELSIF current_recipe IS DISTINCT FROM expected OR current_recipe->>'freezerItemType'='ingredient' THEN
    RAISE EXCEPTION 'Recipe changed; reopen the recipe' USING ERRCODE='PT409';
  END IF;

  IF current_recipe ? 'shoppingIntents' AND jsonb_array_length(current_recipe->'shoppingIntents')>0
    AND (changes='null'::jsonb OR (changes ? 'recipeIngredients' AND changes->'recipeIngredients' IS DISTINCT FROM current_recipe->'recipeIngredients')
      OR (changes ? 'recipeServings' AND changes->'recipeServings' IS DISTINCT FROM current_recipe->'recipeServings')) THEN
    IF jsonb_typeof(linked) IS DISTINCT FROM 'object' OR linked-ARRAY['scope','shopping','intents']<>'{}'::jsonb
      OR NOT linked ?& ARRAY['scope','shopping'] OR (changes<>'null'::jsonb AND NOT linked ? 'intents') THEN
      RAISE EXCEPTION 'Linked shopping requires recalculation; refresh the app' USING ERRCODE='PT409';
    END IF;
    PERFORM public._linked_recipe_shopping_scope(p_household_id,linked->'scope');
    IF changes<>'null'::jsonb THEN
      PERFORM public._validate_recipe_shopping_intents(linked->'intents');
      IF (SELECT jsonb_agg(x-'omit' ORDER BY x->>'id') FROM jsonb_array_elements(linked->'intents') x)
        IS DISTINCT FROM (SELECT jsonb_agg(x-'omit' ORDER BY x->>'id') FROM jsonb_array_elements(current_recipe->'shoppingIntents') x) THEN
        RAISE EXCEPTION 'Recipe shopping target changed' USING ERRCODE='PT409';
      END IF;
    END IF;
  ELSIF linked IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected linked shopping update' USING ERRCODE='22023';
  END IF;

  IF changes='null'::jsonb THEN
    -- Do not delete a template referenced by any current or historical plan,
    -- nor a row carrying physical portions. Storage files are retained.
    IF current_recipe->'portions' IS DISTINCT FROM '0'::jsonb
      OR coalesce(current_recipe->'small','0'::jsonb) IS DISTINCT FROM '0'::jsonb
      OR current_recipe ? 'portionLocations'
      OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id
        AND kind IN ('cook','plan') AND data->>'mealId'=recipe_id) THEN
      RAISE EXCEPTION 'Recipe has stored portions or plan references' USING ERRCODE='PT409';
    END IF;
  ELSE
    FOREACH field_name IN ARRAY ARRAY['name','category','recipeUrl','recipeText','photoPath','pdfPath'] LOOP
      IF changes ? field_name AND jsonb_typeof(changes->field_name) IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'Invalid recipe text field' USING ERRCODE='22023';
      END IF;
    END LOOP;
    IF changes ? 'name' AND (nullif(btrim(changes->>'name'),'') IS NULL OR length(changes->>'name')>300) THEN
      RAISE EXCEPTION 'Invalid recipe name' USING ERRCODE='22023';
    END IF;
    FOREACH field_name IN ARRAY ARRAY['photoPath','pdfPath'] LOOP
      IF changes ? field_name AND changes->field_name IS DISTINCT FROM current_recipe->field_name THEN
        attachment := changes->>field_name;
        IF attachment<>'' AND (left(attachment,length(p_household_id::text||'/recipes/'))<>p_household_id::text||'/recipes/'
          OR substring(attachment FROM length(p_household_id::text||'/recipes/')+1) !~
            CASE WHEN field_name='photoPath' THEN '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' ELSE '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$' END) THEN
          RAISE EXCEPTION 'Invalid recipe attachment path' USING ERRCODE='22023';
        END IF;
      END IF;
    END LOOP;
    IF changes ? 'ingredients' THEN
      IF jsonb_typeof(changes->'ingredients') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid ingredients' USING ERRCODE='22023';
      END IF;
      FOR ingredient IN SELECT value FROM jsonb_array_elements(changes->'ingredients') LOOP
        IF jsonb_typeof(ingredient) IS DISTINCT FROM 'object'
          OR jsonb_typeof(ingredient->'name') IS DISTINCT FROM 'string'
          OR public._inventory_number(ingredient->'qty',9007199254740991,true)=0 THEN
          RAISE EXCEPTION 'Invalid legacy ingredient' USING ERRCODE='22023';
        END IF;
      END LOOP;
    END IF;
    IF expected='null'::jsonb THEN
      next_recipe := jsonb_build_object('id',recipe_id,'date',(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date,
        'portions',0,'small',0,'location','Großer Gefrierschrank','box','','category','','recipeUrl','',
        'recipeText','','photoPath','','pdfPath','','ingredients','[]'::jsonb) || changes;
    ELSE
      next_recipe := current_recipe || changes;
      IF linked IS NOT NULL THEN next_recipe:=jsonb_set(next_recipe,'{shoppingIntents}',linked->'intents'); END IF;
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF changes='null'::jsonb THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=recipe_id AND kind='meal';
  ELSIF expected='null'::jsonb THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,recipe_id,'meal',next_recipe,NULL);
  ELSE
    UPDATE public.household_items SET data=next_recipe,client=NULL
      WHERE household_id=p_household_id AND id=recipe_id AND kind='meal';
  END IF;
  IF linked IS NOT NULL THEN linked_records:=public._apply_linked_recipe_shopping(p_household_id,linked->'shopping'); END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'recipeId',recipe_id,
    'deleted',changes='null'::jsonb,'records',jsonb_build_array(jsonb_build_object('id',recipe_id,'kind','meal'))||linked_records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_normalized_recipe(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mutate_normalized_recipe(uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_normalized_manual_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'delete_normalized_manual_shopping_item';
  item_id text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  item jsonb;
  receipt jsonb;
  prefix constant text := 'physical-manual:';
  shortage_key jsonb;
  unit text;
  linked_meal jsonb;
  linked_intents jsonb;
  records jsonb;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['id','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(item_id),'') IS NULL
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM item_id
    OR jsonb_typeof(expected->'done') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Invalid shopping removal request' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO item FROM public.household_items
    WHERE household_id=p_household_id AND id=item_id AND kind='shopping' FOR UPDATE;
  IF NOT FOUND OR item IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE='PT409';
  END IF;

  -- Block automatic entries and purchase history for both manual row types.
  IF item_id ~ '^(auto|rez|check|dismiss|bought|restock):'
    OR item-ARRAY['id','name','qty','done','unit','auto','note','stockId','productId','catalogProductId','recipeLink']<>'{}'::jsonb
    OR coalesce(item->'auto','false'::jsonb) IS DISTINCT FROM 'false'::jsonb
    OR item->>'stockId' IS NOT NULL OR item->>'productId' IS NOT NULL OR item->>'catalogProductId' IS NOT NULL
    OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
    OR jsonb_typeof(item->'qty') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Shopping row is not a plain manual item' USING ERRCODE='PT409';
  END IF;
  IF public._inventory_number(item->'qty',9007199254740991,false)<=0 THEN
    RAISE EXCEPTION 'Shopping row quantity is invalid' USING ERRCODE='PT409';
  END IF;

  IF starts_with(item_id,'physical-manual:linked:') THEN
    IF item->'done' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(item->'recipeLink') IS DISTINCT FROM 'object'
      OR substr(item_id,length('physical-manual:linked:')+1)::jsonb IS DISTINCT FROM jsonb_build_array(
       item->'recipeLink'->>'recipeId',item->'recipeLink'->>'sourceId',item->'recipeLink'->>'ingredientId') THEN
      RAISE EXCEPTION 'Invalid linked ingredient' USING ERRCODE='PT409';
    END IF;
  ELSIF starts_with(item_id,prefix) THEN
    unit := item->>'unit';
    IF item->'done' IS DISTINCT FROM 'false'::jsonb
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string' OR unit NOT IN ('g','ml','Stk')
      OR char_length(item_id)>1024 OR char_length(item->>'name')>400 THEN
      RAISE EXCEPTION 'Shopping row is not a pending manual recipe ingredient' USING ERRCODE='PT409';
    END IF;
    BEGIN
      shortage_key := substr(item_id,length(prefix)+1)::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END;
    IF jsonb_typeof(shortage_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END IF;
    IF jsonb_array_length(shortage_key)<>2 OR jsonb_typeof(shortage_key->0) IS DISTINCT FROM 'string'
      OR shortage_key->>0 IS DISTINCT FROM normalize(lower(btrim(regexp_replace(item->>'name','[[:space:]]+',' ','g'))),NFC)
      OR shortage_key->>1 IS DISTINCT FROM unit THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  records:=jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping'));
  IF starts_with(item_id,'physical-manual:linked:') THEN
    SELECT data INTO linked_meal FROM public.household_items WHERE household_id=p_household_id AND kind='meal' AND id=item->'recipeLink'->>'recipeId' FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(linked_meal->'shoppingIntents','[]'::jsonb)) x
      WHERE x->>'id'=item->'recipeLink'->>'sourceId') THEN
      RAISE EXCEPTION 'Linked source changed' USING ERRCODE='PT409';
    END IF;
    SELECT jsonb_agg(CASE WHEN x->>'id'=item->'recipeLink'->>'sourceId'
      THEN jsonb_set(x,'{omit}',(SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements(coalesce(x->'omit','[]'::jsonb)||jsonb_build_array(item->'recipeLink'->>'ingredientId')) value))
      ELSE x END ORDER BY ord) INTO linked_intents
      FROM jsonb_array_elements(linked_meal->'shoppingIntents') WITH ORDINALITY t(x,ord);
    UPDATE public.household_items SET data=jsonb_set(data,'{shoppingIntents}',linked_intents)
      WHERE household_id=p_household_id AND id=item->'recipeLink'->>'recipeId' AND kind='meal';
    records:=records||jsonb_build_array(jsonb_build_object('id',item->'recipeLink'->>'recipeId','kind','meal'));
  END IF;
  DELETE FROM public.household_items WHERE household_id=p_household_id AND id=item_id AND kind='shopping';

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,'deleted',true,
    'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_normalized_manual_shopping_item(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delete_normalized_manual_shopping_item(uuid,uuid,jsonb) TO authenticated;


CREATE FUNCTION public._close_linked_recipe_shopping(hid uuid, recipe_id text, source_id text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  meal jsonb;
  intents jsonb;
  records jsonb := '[]'::jsonb;
  shopping_id text;
BEGIN
  SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND id=recipe_id AND kind='meal' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(meal->'shoppingIntents','[]'::jsonb)) x WHERE x->>'id'=source_id) THEN
    RETURN records;
  END IF;
  SELECT coalesce(jsonb_agg(x),'[]'::jsonb) INTO intents FROM jsonb_array_elements(meal->'shoppingIntents') x WHERE x->>'id'<>source_id;
  UPDATE public.household_items SET data=jsonb_set(data,'{shoppingIntents}',intents) WHERE household_id=hid AND id=recipe_id AND kind='meal';
  records:=jsonb_build_array(jsonb_build_object('id',recipe_id,'kind','meal'));
  FOR shopping_id IN DELETE FROM public.household_items WHERE household_id=hid AND kind='shopping'
    AND starts_with(id,'physical-manual:linked:') AND data->'done'='false'::jsonb
    AND data->'recipeLink'->>'recipeId'=recipe_id AND data->'recipeLink'->>'sourceId'=source_id RETURNING id LOOP
    records:=records||jsonb_build_array(jsonb_build_object('id',shopping_id,'kind','shopping'));
  END LOOP;
  RETURN records;
END $$;
REVOKE ALL ON FUNCTION public._close_linked_recipe_shopping(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.set_normalized_cooking_slot(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'set_normalized_cooking_slot';
  slot_no integer;
  slot_id text;
  meal_id text := p_payload->>'mealId';
  current_slot jsonb;
  target_kind text;
  meal jsonb;
  saved jsonb;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
  closed_links jsonb:='[]'::jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['slot','mealId','expected'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'slot') IS DISTINCT FROM 'number'
    OR p_payload->>'slot' NOT IN ('1','2')
    OR coalesce(jsonb_typeof(p_payload->'mealId'),'') NOT IN ('string','null')
    OR coalesce(jsonb_typeof(p_payload->'expected'),'') NOT IN ('object','null')
    OR (meal_id IS NOT NULL AND nullif(btrim(meal_id),'') IS NULL)
    OR (meal_id IS NULL AND p_payload->'expected'='null'::jsonb) THEN
    RAISE EXCEPTION 'Invalid cooking slot request' USING ERRCODE='22023';
  END IF;
  slot_no := (p_payload->>'slot')::integer;
  slot_id := 'cook:' || slot_no;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT kind,data INTO target_kind,current_slot FROM public.household_items
    WHERE household_id=p_household_id AND id=slot_id FOR UPDATE;
  IF (target_kind IS NOT NULL AND target_kind <> 'cook')
    OR coalesce(current_slot,'null'::jsonb) IS DISTINCT FROM p_payload->'expected' THEN
    RAISE EXCEPTION 'The cooking slot has changed; reload before editing' USING ERRCODE='PT409';
  END IF;
  IF meal_id IS NOT NULL THEN
    SELECT data INTO meal FROM public.household_items
      WHERE household_id=p_household_id AND kind='meal' AND id=meal_id FOR SHARE;
    IF NOT FOUND OR meal->>'freezerItemType'='ingredient'
      OR nullif(btrim(meal->>'name'),'') IS NULL THEN
      RAISE EXCEPTION 'Only an existing recipe in this household can be planned' USING ERRCODE='22023';
    END IF;
    saved := jsonb_build_object('id',slot_id,'slot',slot_no,'mealId',meal_id,
      'name',meal->>'name','instanceId',p_operation_id);
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF current_slot IS NOT NULL THEN
    closed_links:=public._close_linked_recipe_shopping(p_household_id,current_slot->>'mealId','cook:'||coalesce(current_slot->>'instanceId',current_slot->>'id'));
  END IF;
  IF meal_id IS NULL THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=slot_id AND kind='cook';
  ELSIF target_kind IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,slot_id,'cook',saved,NULL);
  ELSE
    UPDATE public.household_items SET data=saved,client=NULL
      WHERE household_id=p_household_id AND id=slot_id AND kind='cook';
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'slotId',slot_id,
    'mealId',meal_id,'instanceId',CASE WHEN meal_id IS NOT NULL THEN p_operation_id END,
    'records',jsonb_build_array(jsonb_build_object('id',slot_id,'kind','cook'))||closed_links);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.set_normalized_cooking_slot(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_normalized_cooking_slot(uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public._run_normalized_cooking(hid uuid, op uuid, action_name text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  cooking_result jsonb;
  closed_links jsonb;
  recipe_id text;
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
  cooking_result := public._apply_inventory_workflow(hid,op,action_name,payload || '{"_normalizedCooking":true}'::jsonb);
  IF cooking_result->'replayed'='false'::jsonb THEN
    recipe_id:=CASE WHEN action_name='complete_cooking' THEN payload->'cook'->>'mealId' ELSE payload->>'mealId' END;
    closed_links:=public._close_linked_recipe_shopping(hid,recipe_id,CASE WHEN action_name='complete_cooking'
      THEN 'cook:'||coalesce(payload->'cook'->>'instanceId',payload->'cook'->>'id') ELSE 'recommendation' END);
    cooking_result:=jsonb_set(cooking_result,'{records}',cooking_result->'records'||closed_links);
    UPDATE public.inventory_operations SET result=cooking_result WHERE household_id=hid AND operation_id=op;
  END IF;
  -- A legacy recipe can reference the same placement more than once.
  -- Reconcile that placement once while retaining each distinct movement.
  cooking_result := jsonb_set(cooking_result,'{records}',(
    SELECT jsonb_agg(record ORDER BY first_index) FROM (
      SELECT record,min(position) AS first_index
      FROM jsonb_array_elements(cooking_result->'records') WITH ORDINALITY AS r(record,position)
      GROUP BY record
    ) AS unique_records
  ));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  RETURN cooking_result || jsonb_build_object('action',CASE action_name
    WHEN 'complete_cooking' THEN 'complete_normalized_cooking' ELSE 'recook_normalized_meal' END);
END;
$$;
REVOKE ALL ON FUNCTION public._run_normalized_cooking(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.assign_normalized_recipe_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'assign_normalized_recipe_stock';
  meal_id text := p_payload->>'mealId';
  stock_id text := p_payload->>'stockId';
  ingredient_index integer;
  path text[];
  meal jsonb;
  stock jsonb;
  product jsonb;
  ingredients jsonb;
  ingredient jsonb;
  reference jsonb;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['mealId','stockId','index','expectedIngredients'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'mealId') IS DISTINCT FROM 'string' OR nullif(btrim(meal_id),'') IS NULL
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string' OR nullif(btrim(stock_id),'') IS NULL
    OR jsonb_typeof(p_payload->'index') IS DISTINCT FROM 'number'
    OR coalesce(p_payload->>'index','') !~ '^(0|[1-9][0-9]{0,8})$'
    OR jsonb_typeof(p_payload->'expectedIngredients') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid ingredient assignment' USING ERRCODE='22023';
  END IF;
  ingredient_index := (p_payload->>'index')::integer;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO meal FROM public.household_items
    WHERE household_id=p_household_id AND id=meal_id AND kind='meal' FOR UPDATE;
  IF NOT FOUND OR meal->>'freezerItemType'='ingredient' THEN
    RAISE EXCEPTION 'Recipe not available' USING ERRCODE='P0002';
  END IF;
  IF jsonb_array_length(coalesce(meal->'shoppingIntents','[]'::jsonb))>0 THEN
    RAISE EXCEPTION 'Linked shopping requires recalculation; refresh the app' USING ERRCODE='PT409';
  END IF;
  ingredients := meal->'recipeIngredients';
  IF ingredients IS DISTINCT FROM p_payload->'expectedIngredients' THEN
    RAISE EXCEPTION 'Recipe ingredients changed; reopen the assignment' USING ERRCODE='PT409';
  END IF;
  ingredient := ingredients->ingredient_index;
  IF jsonb_typeof(ingredient) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Ingredient not found at this index' USING ERRCODE='22023';
  END IF;

  SELECT data INTO stock FROM public.household_items
    WHERE household_id=p_household_id AND id=stock_id AND kind='stock' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected stock is no longer available' USING ERRCODE='P0002'; END IF;
  SELECT data INTO product FROM public.household_items
    WHERE household_id=p_household_id AND id=stock->>'productId' AND kind='product' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected product is no longer available' USING ERRCODE='P0002'; END IF;
  reference := jsonb_build_object('stockId',stock_id,'productId',product->>'id')
    || CASE WHEN length(product->>'ean') BETWEEN 1 AND 200 AND product->>'ean' ~ '[^[:space:]]'
      THEN jsonb_build_object('productEan',product->>'ean') ELSE '{}'::jsonb END;
  -- The product identity survives a later stock relocation; freezer placement
  -- is inventory metadata and must not be copied into the recipe.
  IF ingredient->>'stockId'=stock_id AND ingredient->>'productId'=product->>'id' THEN
    path := NULL;
  ELSE
    path := ARRAY['recipeIngredients', ingredient_index::text];
    ingredient := (ingredient - ARRAY['stockId','productId','productEan','catalogProductId','reuseMapping']) || reference;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF path IS NOT NULL THEN
    UPDATE public.household_items SET data=jsonb_set(data,path,ingredient),client=NULL
      WHERE household_id=p_household_id AND id=meal_id AND kind='meal';
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'mealId',meal_id,
    'stockId',stock_id,'productId',product->>'id','index',ingredient_index,
    'records',jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_normalized_recipe_stock(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.assign_normalized_recipe_stock(uuid,uuid,jsonb) TO authenticated;

COMMIT;
