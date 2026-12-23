-- Only disposable empty test DB, all fixtures rolled back.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;
DO $test$
DECLARE
 actor uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); hid uuid; loc text;
 stock jsonb; sid text; pid text; rid text:=gen_random_uuid()::text;
 ingredient jsonb; cook jsonb; payload jsonb; receipt jsonb; before_data jsonb; after_data jsonb;
 op uuid; j integer; count_logs integer;
BEGIN
 IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Isolated empty test DB required'; END IF;
 IF public._measured_recipe_stock_plan('{"closed":2,"opened":1,"openedRemaining":200,"remainingEstimated":false,"packSize":500,"packUnit":"g"}',350)
   IS DISTINCT FROM '{"closed":1,"opened":1,"openedRemaining":350,"remainingEstimated":false}'::jsonb
 THEN RAISE EXCEPTION 'Known opened + newly opened quantity wrong'; END IF;
 IF public._measured_recipe_stock_plan('{"closed":1,"opened":2,"openedRemaining":300,"packSize":500,"packUnit":"g"}',300)
   IS DISTINCT FROM '{"closed":1,"opened":0,"openedRemaining":null,"remainingEstimated":false}'::jsonb
 THEN RAISE EXCEPTION 'Exhausted measured aggregate not cleared'; END IF;
 IF public._measured_recipe_stock_plan('{"closed":1,"opened":2,"openedRemaining":300,"packSize":500,"packUnit":"g"}',250) IS NOT NULL
 OR public._measured_recipe_stock_plan('{"closed":1,"opened":1,"openedRemaining":300,"remainingEstimated":true,"packSize":500,"packUnit":"g"}',250) IS NOT NULL
 OR public._measured_recipe_stock_plan('{"closed":0,"opened":1,"openedRemaining":null,"packSize":500,"packUnit":"g"}',250) IS NOT NULL
 OR public._measured_recipe_stock_plan('{"closed":0,"opened":1,"openedRemaining":200,"packSize":500,"packUnit":"g"}',250) IS NOT NULL
 OR public._measured_recipe_stock_plan('{"closed":1,"opened":0,"packSize":4,"packUnit":"pieces"}',1.5) IS NOT NULL
 THEN RAISE EXCEPTION 'Uncertain, inadequate or fractional piece stock was guessed'; END IF;
 IF public._measured_recipe_stock_plan('{"closed":1,"opened":0,"packSize":4,"packUnit":"pieces"}',2)
   IS DISTINCT FROM '{"closed":0,"opened":1,"openedRemaining":2,"remainingEstimated":false}'::jsonb
 THEN RAISE EXCEPTION 'Piece count not preserved'; END IF;
 IF has_function_privilege('authenticated','public._measured_recipe_stock_plan(jsonb,numeric)','EXECUTE') OR
    has_function_privilege('anon','public._measured_recipe_cooking_plan(uuid,jsonb,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Private helpers exposed'; END IF;
 INSERT INTO auth.users(id,aud,role,email) VALUES
  (actor,'authenticated','authenticated',actor||'@example.invalid'),(outsider,'authenticated','authenticated',outsider||'@example.invalid');
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 SET LOCAL ROLE authenticated;
 hid:=public.create_normalized_household('Measured inventory fixture');
 SELECT id INTO loc FROM public.household_items WHERE household_id=hid AND kind='location' AND data->>'type'='cabinet' LIMIT 1;
 stock:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
   'name','Fixture measured rice','ean','','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
   'stockUnit','packages','packSize',500,'packUnit','g','closed',1,'opened',0,'openedRemaining',NULL,
   'remainingEstimated',false,'min',0,'expiry',''));
 sid:=stock->>'stockId';pid:=stock->>'productId';
 ingredient:=jsonb_build_array(jsonb_build_object('name','Fixture rice','qty',0.25,'unit','kg','productId',pid,'stockId',sid));
 PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_build_object('id',rid,'expected',NULL,'changes',
  jsonb_build_object('name','Fixture meal','recipeServings',2,'recipeIngredients',ingredient,'ingredients','[]'::jsonb)));
 FOR j IN 1..2 LOOP
  PERFORM public.set_normalized_cooking_slot(hid,gen_random_uuid(),jsonb_build_object('slot',1,'mealId',rid,'expected',NULL));
  SELECT data INTO cook FROM public.household_items WHERE household_id=hid AND id='cook:1';
  SELECT data->'recipeIngredients' INTO ingredient FROM public.household_items WHERE household_id=hid AND id=rid;
  SELECT data INTO before_data FROM public.household_items WHERE household_id=hid AND id=sid;
  payload:=jsonb_build_object('cook',cook,'medium',0,'small',0,'cookedServings',2,'expectedRecipeServings',2,'expectedRecipeIngredients',ingredient);
  op:=gen_random_uuid();
  BEGIN
   PERFORM public.complete_normalized_cooking(hid,op,payload||'{"expectedRecipeServings":3}'::jsonb);
   RAISE EXCEPTION 'Stale recipe accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=sid) IS DISTINCT FROM before_data
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1')
  THEN RAISE EXCEPTION 'Rejected operation changed inventory or plan'; END IF;
  receipt:=public.complete_normalized_cooking(hid,op,payload);
  SELECT data INTO after_data FROM public.household_items WHERE household_id=hid AND id=sid;
  IF receipt->'review' IS DISTINCT FROM '[]'::jsonb OR after_data->'closed'<>'0'::jsonb
    OR after_data->'opened' IS DISTINCT FROM to_jsonb(2-j)
    OR after_data->'openedRemaining' IS DISTINCT FROM (CASE WHEN j=1 THEN '250'::jsonb ELSE 'null'::jsonb END)
    OR after_data->'remainingEstimated' IS DISTINCT FROM 'false'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1')
  THEN RAISE EXCEPTION 'Physical deduction failed: % %',after_data,receipt; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log'
      AND id LIKE 'workflow:'||op||':%' AND data->'qty'='0.5'::jsonb AND data->>'type'='out')
  THEN RAISE EXCEPTION 'Package-equivalent movement missing'; END IF;
  SELECT count(*) INTO count_logs FROM public.household_items WHERE household_id=hid AND kind='log';
  IF public.complete_normalized_cooking(hid,op,payload)->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=sid) IS DISTINCT FROM after_data
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>count_logs
  THEN RAISE EXCEPTION 'Replay deducted again'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
 BEGIN
  PERFORM public.complete_normalized_cooking(hid,gen_random_uuid(),payload); RAISE EXCEPTION 'Outsider accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
END $test$;
ROLLBACK;
SELECT 'PASS: measured cooking partial packages, opened stock, replay, stale and household access' AS result;
