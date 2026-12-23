-- Run only against an empty, isolated test database. All changes roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;
CREATE FUNCTION public._test_linked_scope(hid uuid) RETURNS jsonb
LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_object_agg(k,coalesce((SELECT jsonb_agg(data ORDER BY id COLLATE "C")
 FROM public.household_items WHERE household_id=hid AND kind=k),'[]'::jsonb))
 FROM unnest(ARRAY['meal','stock','product','cook','shopping']) k
$$;
GRANT EXECUTE ON FUNCTION public._test_linked_scope(uuid) TO authenticated;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  rid text:=gen_random_uuid()::text; location_id text; stock_result jsonb; stock_before jsonb;
  meal jsonb; ingredients jsonb; intents jsonb; id text; line jsonb; payload jsonb; scope jsonb; checked_scope jsonb;
  rename_changes jsonb; op uuid; result jsonb; previous jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use an isolated empty test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Linked recipe fixture');
  SELECT i.id INTO location_id FROM public.household_items i WHERE household_id=hid AND kind='location' AND data->>'type'='cabinet' LIMIT 1;
  stock_result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture beans','ean','','locationId',location_id,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',500,'packUnit','g','closed',1,'opened',0,'openedRemaining',NULL,
    'remainingEstimated',false,'min',0,'expiry',''));
  PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_build_object('id',rid,'expected',NULL,'changes',
    jsonb_build_object('name','Fixture recipe','recipeServings',2,'recipeIngredients',jsonb_build_array(
       jsonb_build_object('name','Fixture beans','qty',400,'unit','g','productId',stock_result->>'productId')),
       'ingredients','[]'::jsonb)));
  SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND kind='meal' AND public.household_items.id=rid;
  SELECT data INTO stock_before FROM public.household_items WHERE household_id=hid AND kind='stock';
  ingredients:=jsonb_set(meal->'recipeIngredients','{0,shoppingIngredientId}','"legacy:0"'::jsonb,true);
  intents:='[{"id":"recommendation","targetServings":2}]'::jsonb;
  payload:=jsonb_build_object('linked',jsonb_build_object('recipes',jsonb_build_array(
    jsonb_build_object('id',rid,'expected',meal,'intents',intents,'ingredients',ingredients)),
    'scope',public._test_linked_scope(hid),'shopping','[]'::jsonb));
  PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),payload);
  SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND kind='meal' AND public.household_items.id=rid;
  IF meal->'shoppingIntents' IS DISTINCT FROM intents OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='shopping') THEN
    RAISE EXCEPTION 'Zero-shortage intent not saved correctly';
  END IF;
  id:='physical-manual:linked:["'||rid||'","recommendation","legacy:0"]';
  line:=jsonb_build_object('id',id,'name','Fixture beans','qty',1100,'unit','g','done',false,'recipeLink',
    jsonb_build_object('recipeId',rid,'sourceId','recommendation','ingredientId','legacy:0','targetServings',8,'recipeName','Fixture recipe'));
  intents:='[{"id":"recommendation","targetServings":8}]'::jsonb;
  scope:=public._test_linked_scope(hid);
  payload:=jsonb_build_object('linked',jsonb_build_object('recipes',jsonb_build_array(
    jsonb_build_object('id',rid,'expected',meal,'intents',intents,'ingredients',ingredients)),
    'scope',scope,'shopping',jsonb_build_array(jsonb_build_object('id',id,'expected',NULL,'next',line))));
  op:=gen_random_uuid(); PERFORM public.add_normalized_recipe_shortages(hid,op,payload);
  result:=public.add_normalized_recipe_shortages(hid,op,payload);
  IF result->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Replay failed'; END IF;
  BEGIN
    PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Stale snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND kind='meal' AND public.household_items.id=rid;
  scope:=public._test_linked_scope(hid); -- owner snapshot before concurrent cart check
  op:=gen_random_uuid();
  payload:=jsonb_build_object('id',id,'expected',line,'checked',true);
  result:=public.set_normalized_manual_shopping_checked(hid,op,payload);
  IF public.set_normalized_manual_shopping_checked(hid,op,payload)->'replayed' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Recipe cart check replay failed';
  END IF;
  SELECT data INTO previous FROM public.household_items WHERE household_id=hid AND kind='shopping' AND public.household_items.id=line->>'id';
  IF previous IS DISTINCT FROM line||'{"cartChecked":true}'::jsonb OR previous->'done' IS DISTINCT FROM 'false'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND kind='stock') IS DISTINCT FROM stock_before THEN
    RAISE EXCEPTION 'Recipe cart check changed quantity, stock or completion';
  END IF;
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Stale check accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- A no-op recalculation from the stale unchecked scope preserves the actual check.
  PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),jsonb_build_object('linked',jsonb_build_object('recipes',jsonb_build_array(jsonb_build_object('id',rid,'expected',meal,'intents',intents,'ingredients',ingredients)),'scope',scope,'shopping','[]'::jsonb)));
  IF (SELECT data->'cartChecked' FROM public.household_items WHERE household_id=hid AND public.household_items.id=line->>'id') IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Unchanged requirement lost concurrent check'; END IF;
  checked_scope:=public._test_linked_scope(hid);
  PERFORM public.set_normalized_manual_shopping_checked(hid,gen_random_uuid(),jsonb_build_object('id',id,'expected',previous,'checked',false));
  -- Reverse race: unchanged recalculation from a stale checked snapshot must
  -- not resurrect a peer's uncheck.
  PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),jsonb_build_object('linked',jsonb_build_object('recipes',jsonb_build_array(jsonb_build_object('id',rid,'expected',meal,'intents',intents,'ingredients',ingredients)),'scope',checked_scope,'shopping','[]'::jsonb)));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND public.household_items.id=line->>'id') IS DISTINCT FROM line THEN RAISE EXCEPTION 'Stale checked snapshot resurrected a cart check'; END IF;
  PERFORM public.set_normalized_manual_shopping_checked(hid,gen_random_uuid(),jsonb_build_object('id',id,'expected',line,'checked',true));
  rename_changes:=jsonb_build_object('recipeIngredients',jsonb_set(ingredients,'{0,name}','"Fixture renamed beans"'::jsonb));
  previous:=line; line:=jsonb_set(line-'cartChecked','{name}','"Fixture renamed beans"'::jsonb);
  payload:=jsonb_build_object('id',rid,'expected',meal,'changes',rename_changes,'linkedShopping',
    jsonb_build_object('scope',scope,'intents',intents,'shopping',jsonb_build_array(jsonb_build_object('id',id,'expected',previous,'next',line))));
  -- Omitted rows, physical quantity or other snapshot differences still conflict.
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_set(payload,'{linkedShopping,scope,shopping}','[]'::jsonb));
    RAISE EXCEPTION 'Missing row snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_set(payload,'{linkedShopping,scope,shopping,0,qty}','999'::jsonb));
    RAISE EXCEPTION 'Stale physical scope accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- A changed physical quantity must still conflict; only the check bit can differ.
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_set(payload,'{linkedShopping,shopping,0,expected,qty}','999'::jsonb));
    RAISE EXCEPTION 'Stale physical row accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),payload);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND public.household_items.id=line->>'id') IS DISTINCT FROM line THEN
    RAISE EXCEPTION 'Concurrent check prevented rename or leaked into changed requirement';
  END IF;
  SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND kind='meal' AND public.household_items.id=rid;
  intents:='[{"id":"recommendation","targetServings":2}]'::jsonb;
  payload:=jsonb_build_object('linked',jsonb_build_object('recipes',jsonb_build_array(
    jsonb_build_object('id',rid,'expected',meal,'intents',intents,'ingredients',meal->'recipeIngredients')),
    'scope',public._test_linked_scope(hid),'shopping',jsonb_build_array(jsonb_build_object('id',id,'expected',line,'next',NULL))));
  PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),payload);
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='shopping')
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND kind='stock') IS DISTINCT FROM stock_before THEN
    RAISE EXCEPTION 'Decrease changed inventory or left obsolete shopping';
  END IF;
  SELECT data INTO meal FROM public.household_items WHERE household_id=hid AND kind='meal' AND public.household_items.id=rid;
  intents:='[{"id":"recommendation","targetServings":8}]'::jsonb;
  payload:=jsonb_build_object('linked',jsonb_build_object('recipes',jsonb_build_array(
    jsonb_build_object('id',rid,'expected',meal,'intents',intents,'ingredients',meal->'recipeIngredients')),
    'scope',public._test_linked_scope(hid),'shopping',jsonb_build_array(jsonb_build_object('id',id,'expected',NULL,'next',line))));
  PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),payload);
  result:=public.delete_normalized_manual_shopping_item(hid,gen_random_uuid(),jsonb_build_object('id',id,'expected',line));
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'records') x WHERE x->>'id'=rid AND x->>'kind'='meal')
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='meal' AND data->'shoppingIntents'->0->'omit'='["legacy:0"]'::jsonb)
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='shopping') THEN
    RAISE EXCEPTION 'Explicit deletion did not persist source omission';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.add_normalized_recipe_shortages(hid,gen_random_uuid(),payload); RAISE EXCEPTION 'Outsider accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END $test$;
ROLLBACK;
SELECT 'PASS: linked recipe shopping intent, stale CAS, rename, decrease, outsider isolation' AS result;
