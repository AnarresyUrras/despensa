-- Disposable DB only, with two fictional Auth users. No data are committed.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $setup$
DECLARE
  a uuid; b uuid;
  hid uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  pantry text := 'loc-'||gen_random_uuid();
  freezer text := 'loc-'||gen_random_uuid();
  bean text := 'product-'||gen_random_uuid();
  wrong text := 'product-'||gen_random_uuid();
BEGIN
  SELECT id INTO STRICT a FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT b FROM auth.users WHERE id<>a ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
  SELECT id,'Fictional recipe assignment',upper(substr(replace(id::text,'-',''),1,10)),a
  FROM unnest(ARRAY[hid,other_household]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES
    (hid,a,'owner'),(hid,b,'member');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'fixture-recipe','meal','{"id":"fixture-recipe","name":"Fixture stew","date":"2026-01-01","portions":0,"small":0,"recipeServings":2,"recipeIngredients":[{"name":"Green beans for stew","qty":400,"unit":"g"},{"name":"Untracked spice","qty":2,"unit":"g"}],"recipeSteps":["Cook"],"ingredients":[]}'),
    (other_household,'other-stock','stock','{"id":"other-stock","name":"Legacy stock","closed":1,"opened":0,"location":"Schrank 1","unit":"Packungen"}');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,pantry,'location',jsonb_build_object('id',pantry,'type','custom','customName','Pantry')),
    (hid,freezer,'location',jsonb_build_object('id',freezer,'type','custom','customName','Gefrierschrank')),
    (hid,bean,'product',jsonb_build_object('id',bean,'name','Frozen beans studied','ean','0001234','categoryId',NULL,
      'defaultLocationId',freezer,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,wrong,'product',jsonb_build_object('id',wrong,'name','Green beans for stew','ean','','categoryId',NULL,
      'defaultLocationId',pantry,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,'frozen-beans','stock',jsonb_build_object('id','frozen-beans','productId',bean,'locationId',freezer,
      'closed',3,'opened',1,'openedRemaining',100,'min',0,'freezerBoxId','freezer-box:a')),
    (hid,'pantry-beans','stock',jsonb_build_object('id','pantry-beans','productId',wrong,'locationId',pantry,
      'closed',5,'opened',0,'openedRemaining',NULL,'min',0)),
    (hid,'freezer-layout:a','freezer_layout','{"id":"freezer-layout:a","name":"Fixture freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  PERFORM set_config('lens_fixture.hid',hid::text,true);
  PERFORM set_config('lens_fixture.other',other_household::text,true);
  PERFORM set_config('lens_fixture.a',a::text,true);
  PERFORM set_config('lens_fixture.b',b::text,true);
  PERFORM set_config('lens_fixture.bean',bean,true);
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  IF has_function_privilege('anon','public.assign_normalized_recipe_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected anonymous recipe assignment privileges';
  END IF;
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid uuid := current_setting('lens_fixture.hid')::uuid;
  other_household uuid := current_setting('lens_fixture.other')::uuid;
  bean text := current_setting('lens_fixture.bean');
  op uuid := gen_random_uuid();
  original jsonb;
  linked jsonb;
  original_stock jsonb;
  payload jsonb;
  receipt jsonb;
  cook jsonb;
BEGIN
  SELECT data INTO STRICT original FROM public.household_items WHERE household_id=hid AND id='fixture-recipe';
  SELECT data INTO STRICT original_stock FROM public.household_items WHERE household_id=hid AND id='frozen-beans';
  payload := jsonb_build_object('mealId','fixture-recipe','stockId','frozen-beans','index',0,
    'expectedIngredients',original->'recipeIngredients');
  BEGIN
    PERFORM public.assign_normalized_recipe_stock(other_household,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Non-member accessed another household';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  BEGIN
    PERFORM public.assign_normalized_recipe_stock(hid,gen_random_uuid(),payload||'{"stockId":"other-stock"}');
    RAISE EXCEPTION 'Foreign stock was accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  receipt := public.assign_normalized_recipe_stock(hid,op,payload);
  SELECT data INTO STRICT linked FROM public.household_items WHERE household_id=hid AND id='fixture-recipe';
  IF receipt->>'productId' IS DISTINCT FROM bean
    OR linked#>>'{recipeIngredients,0,productId}' IS DISTINCT FROM bean
    OR linked#>>'{recipeIngredients,0,stockId}' IS DISTINCT FROM 'frozen-beans'
    OR linked#>>'{recipeIngredients,0,productEan}' IS DISTINCT FROM '0001234'
    OR linked#>'{recipeIngredients,1}' IS DISTINCT FROM original#>'{recipeIngredients,1}'
    OR linked-'recipeIngredients' IS DISTINCT FROM original-'recipeIngredients'
    OR (linked#>'{recipeIngredients,0}') - ARRAY['productId','stockId','productEan']
      IS DISTINCT FROM original#>'{recipeIngredients,0}'
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='frozen-beans') IS DISTINCT FROM original_stock THEN
    RAISE EXCEPTION 'Assignment changed unrelated recipe or stock data';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('lens_fixture.b'),true);
  BEGIN
    PERFORM public.assign_normalized_recipe_stock(hid,gen_random_uuid(),payload||'{"stockId":"pantry-beans"}');
    RAISE EXCEPTION 'Stale assignment overwrote the current reference';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.assign_normalized_recipe_stock(hid,gen_random_uuid(),payload||
    jsonb_build_object('stockId','pantry-beans','expectedIngredients',linked->'recipeIngredients'));
  PERFORM set_config('request.jwt.claim.sub',current_setting('lens_fixture.a'),true);
  receipt := public.assign_normalized_recipe_stock(hid,op,payload);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb OR
    (SELECT data#>>'{recipeIngredients,0,stockId}' FROM public.household_items WHERE household_id=hid AND id='fixture-recipe')
      IS DISTINCT FROM 'pantry-beans' THEN
    RAISE EXCEPTION 'A replay undid the newer pantry selection';
  END IF;
  SELECT data INTO STRICT linked FROM public.household_items WHERE household_id=hid AND id='fixture-recipe';
  PERFORM public.assign_normalized_recipe_stock(hid,gen_random_uuid(),payload||
    jsonb_build_object('expectedIngredients',linked->'recipeIngredients'));
  PERFORM public.set_normalized_cooking_slot(hid,gen_random_uuid(),'{"slot":1,"mealId":"fixture-recipe","expected":null}');
  SELECT data INTO STRICT cook FROM public.household_items WHERE household_id=hid AND id='cook:1';
  PERFORM public.complete_normalized_cooking(hid,gen_random_uuid(),jsonb_build_object('cook',cook,'medium',0,'small',0));
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='frozen-beans') IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='pantry-beans') IS DISTINCT FROM '5'::jsonb THEN
    RAISE EXCEPTION 'Cooking did not use the explicitly linked frozen product';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: v2 freezer and pantry references, cooking, stale edits, and replay' AS result;
