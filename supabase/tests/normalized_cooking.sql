-- Fictional records, preferably on a disposable database. No persistent writes.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $setup$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  nonmember uuid := gen_random_uuid();
  loc text := 'loc-' || gen_random_uuid();
  product text := 'product-' || gen_random_uuid();
  same_name_product text := 'product-' || gen_random_uuid();
  ing jsonb := jsonb_build_array(jsonb_build_object('name','Alias for beans','qty',400,'unit','g','productId',product));
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
  SELECT id,'Fictional v2 cooking',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor
  FROM unnest(ARRAY[hid,legacy,nonmember]) AS f(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES (hid,actor,'owner'),(legacy,actor,'owner');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id IN (hid,nonmember);
  INSERT INTO public.household_storage_v2_transactions VALUES (hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','custom','customName','Gefrierschrank')),
    (hid,product,'product',jsonb_build_object('id',product,'name','Fixture beans','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,same_name_product,'product',jsonb_build_object('id',same_name_product,'name','Alias for beans','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,'beans','stock',jsonb_build_object('id','beans','productId',product,'locationId',loc,
      'closed',3,'opened',1,'openedRemaining',100,'min',0,'freezerBoxId','freezer-box:a')),
    (hid,'not-beans','stock',jsonb_build_object('id','not-beans','productId',same_name_product,'locationId',loc,
      'closed',5,'opened',0,'openedRemaining',NULL,'min',0)),
    (hid,'freezer-layout:a','freezer_layout','{"id":"freezer-layout:a","name":"Fixture freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (hid,'meal','meal',jsonb_build_object('id','meal','name','Bean stew','date','2026-01-01','portions',0,'small',0,
      'ingredients','[]'::jsonb,'recipeServings',2,'recipeIngredients',ing)),
    (hid,'empty','meal',jsonb_build_object('id','empty','name','Bean stew','date','2026-01-01','portions',0,'small',0,
      'ingredients','[]'::jsonb,'recipeServings',2,'recipeIngredients',ing)),
    (hid,'cook:1','cook','{"id":"cook:1","slot":1,"mealId":"meal","name":"Bean stew","instanceId":"fictional"}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  UPDATE public.household_storage_contracts SET writes_paused=true WHERE household_id=hid;
  PERFORM set_config('normalized_cooking.hid',hid::text,true);
  PERFORM set_config('normalized_cooking.legacy',legacy::text,true);
  PERFORM set_config('normalized_cooking.nonmember',nonmember::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  IF has_function_privilege('anon','public.complete_normalized_cooking(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public._run_normalized_cooking(uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected normalized cooking privileges';
  END IF;
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $rejected$
DECLARE
  household uuid := current_setting('normalized_cooking.hid')::uuid;
  legacy uuid := current_setting('normalized_cooking.legacy')::uuid;
  nonmember uuid := current_setting('normalized_cooking.nonmember')::uuid;
BEGIN
  BEGIN
    PERFORM public.complete_normalized_cooking(household,gen_random_uuid(),'{}');
    RAISE EXCEPTION 'A paused household accepted v2 cooking';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.complete_normalized_cooking(legacy,gen_random_uuid(),'{}');
    RAISE EXCEPTION 'A v1 household accepted v2 cooking';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.complete_normalized_cooking(nonmember,gen_random_uuid(),'{}');
    RAISE EXCEPTION 'A nonmember could invoke v2 cooking';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
END;
$rejected$;
RESET ROLE;

UPDATE public.household_storage_contracts SET writes_paused=false
  WHERE household_id=current_setting('normalized_cooking.hid')::uuid;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid uuid := current_setting('normalized_cooking.hid')::uuid;
  op uuid := gen_random_uuid();
  payload jsonb;
  receipt jsonb;
  cook jsonb;
  ing jsonb;
  stock jsonb;
  meal jsonb;
BEGIN
  SELECT data INTO STRICT cook FROM public.household_items WHERE household_id=hid AND id='cook:1';
  SELECT data->'recipeIngredients' INTO STRICT ing FROM public.household_items WHERE household_id=hid AND id='meal';
  payload := jsonb_build_object('cook',cook,'medium',2,'small',1,'cookedServings',4,
    'expectedRecipeServings',2,'expectedRecipeIngredients',ing,
    'freezerLayoutId','freezer-layout:a','freezerBoxId','freezer-box:a');

  BEGIN
    PERFORM public.complete_normalized_cooking(hid,op,payload||'{"freezerBoxId":"missing"}');
    RAISE EXCEPTION 'Invalid freezer box accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM '3'::jsonb THEN
    RAISE EXCEPTION 'Failed operation changed stock';
  END IF;
  receipt := public.complete_normalized_cooking(hid,op,payload);
  SELECT data INTO STRICT stock FROM public.household_items WHERE household_id=hid AND id='beans';
  SELECT data INTO STRICT meal FROM public.household_items WHERE household_id=hid AND id='meal';
  IF receipt->>'action' IS DISTINCT FROM 'complete_normalized_cooking'
    OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb OR receipt->'review' IS DISTINCT FROM '[]'::jsonb
    OR receipt->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:a'
    OR receipt->'cookedServings' IS DISTINCT FROM '4'::jsonb
    OR stock->'closed' IS DISTINCT FROM '1'::jsonb OR stock->'openedRemaining' IS DISTINCT FROM '100'::jsonb
    OR stock->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:a' OR stock ? 'name' OR stock ? 'packSize'
    OR meal->'portions' IS DISTINCT FROM '3'::jsonb OR meal->'small' IS DISTINCT FROM '1'::jsonb
    OR meal->>'box' IS DISTINCT FROM 'freezer-box:a'
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1')
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='not-beans') IS DISTINCT FROM '5'::jsonb THEN
    RAISE EXCEPTION 'Cooking did not reconcile normalized stock and portions';
  END IF;

  receipt := public.complete_normalized_cooking(hid,op,payload);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM stock
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='meal') IS DISTINCT FROM meal THEN
    RAISE EXCEPTION 'Cooking replay changed stock or portions';
  END IF;
  BEGIN
    PERFORM public.complete_normalized_cooking(hid,op,payload||'{"medium":1}');
    RAISE EXCEPTION 'A different request reused the operation ID';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;

  receipt := public.recook_normalized_meal(hid,gen_random_uuid(),jsonb_build_object(
    'mealId','empty','medium',1,'small',0,'freezerLayoutId','freezer-layout:a','freezerBoxId','freezer-box:a'));
  IF receipt->>'action' IS DISTINCT FROM 'recook_normalized_meal'
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM '0'::jsonb THEN
    RAISE EXCEPTION 'Recooking did not use normalized stock';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: normalized cooking and recooking, quantities, freezer, access, atomic rejection and replay' AS result;
