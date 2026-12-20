-- Disposable database with two fictional Auth identities. Roll back every row.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $setup$
DECLARE
  a uuid; b uuid;
  hid uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT a FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT b FROM auth.users WHERE id<>a ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
  SELECT id,'Fictional weekly cooking plan',upper(substr(replace(id::text,'-',''),1,10)),a
  FROM unnest(ARRAY[hid,legacy,other_household]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES
    (hid,a,'owner'), (hid,b,'member'), (legacy,a,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'recipe','meal','{"id":"recipe","name":"Fixture recipe","date":"2026-01-01","portions":0,"small":0,"ingredients":[]}'),
    (hid,'peas','meal','{"id":"peas","name":"Fixture peas","date":"2026-01-01","portions":2,"small":0,"freezerItemType":"ingredient"}'),
    (other_household,'other-recipe','meal','{"id":"other-recipe","name":"Other recipe","date":"2026-01-01","portions":0,"small":0,"ingredients":[]}');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id IN (hid,other_household);
  PERFORM set_config('normalized_plan.a',a::text,true);
  PERFORM set_config('normalized_plan.b',b::text,true);
  PERFORM set_config('normalized_plan.hid',hid::text,true);
  PERFORM set_config('normalized_plan.legacy',legacy::text,true);
  PERFORM set_config('normalized_plan.other',other_household::text,true);
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  IF has_function_privilege('anon','public.set_normalized_cooking_slot(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.set_normalized_cooking_slot(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Invalid weekly cooking slot grants';
  END IF;
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid uuid := current_setting('normalized_plan.hid')::uuid;
  legacy uuid := current_setting('normalized_plan.legacy')::uuid;
  other_household uuid := current_setting('normalized_plan.other')::uuid;
  add_op uuid := gen_random_uuid();
  remove_op uuid := gen_random_uuid();
  replace_op uuid := gen_random_uuid();
  add_payload jsonb := '{"slot":1,"mealId":"recipe","expected":null}';
  previous jsonb;
  replacement jsonb;
  removal jsonb;
  receipt jsonb;
  bad_recipe text;
BEGIN
  BEGIN
    PERFORM public.set_normalized_cooking_slot(legacy,gen_random_uuid(),add_payload);
    RAISE EXCEPTION 'v1 accepted normalized plan writer';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.set_normalized_cooking_slot(other_household,gen_random_uuid(),add_payload);
    RAISE EXCEPTION 'Non-member edited a plan';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  FOREACH bad_recipe IN ARRAY ARRAY['peas','other-recipe','unknown'] LOOP
    BEGIN
      PERFORM public.set_normalized_cooking_slot(hid,gen_random_uuid(),
        add_payload || jsonb_build_object('mealId',bad_recipe));
      RAISE EXCEPTION 'Unassignable recipe was accepted: %',bad_recipe;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  END LOOP;
  receipt := public.set_normalized_cooking_slot(hid,add_op,add_payload);
  SELECT data INTO STRICT previous FROM public.household_items WHERE household_id=hid AND id='cook:1';
  IF receipt->>'instanceId' IS DISTINCT FROM add_op::text
    OR previous->>'instanceId' IS DISTINCT FROM add_op::text
    OR previous->>'name' IS DISTINCT FROM 'Fixture recipe' THEN
    RAISE EXCEPTION 'Scheduling did not persist the server-owned recipe reference';
  END IF;

  -- A second actor can intentionally replace the slot after seeing it.
  PERFORM set_config('request.jwt.claim.sub',current_setting('normalized_plan.b'),true);
  BEGIN
    PERFORM public.set_normalized_cooking_slot(hid,add_op,add_payload);
    RAISE EXCEPTION 'Another actor replayed an operation ID';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  PERFORM public.set_normalized_cooking_slot(hid,replace_op,
    add_payload||jsonb_build_object('expected',previous));
  SELECT data INTO STRICT replacement FROM public.household_items WHERE household_id=hid AND id='cook:1';
  IF replacement->>'instanceId' IS DISTINCT FROM replace_op::text THEN
    RAISE EXCEPTION 'Replacement retained a stale instance ID';
  END IF;

  -- A stale tab must not erase the second actor's recipe, even if it is the same dish.
  PERFORM set_config('request.jwt.claim.sub',current_setting('normalized_plan.a'),true);
  BEGIN
    PERFORM public.set_normalized_cooking_slot(hid,remove_op,
      jsonb_build_object('slot',1,'mealId',NULL,'expected',previous));
    RAISE EXCEPTION 'Stale removal erased another plan';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  removal := jsonb_build_object('slot',1,'mealId',NULL,'expected',replacement);
  receipt := public.set_normalized_cooking_slot(hid,remove_op,removal);
  IF receipt->'mealId' IS DISTINCT FROM 'null'::jsonb
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1')
    OR public.set_normalized_cooking_slot(hid,remove_op,removal)->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR public.set_normalized_cooking_slot(hid,add_op,add_payload)->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1') THEN
    RAISE EXCEPTION 'A replay re-created or failed to delete a slot';
  END IF;

  PERFORM public.set_normalized_cooking_slot(hid,gen_random_uuid(),add_payload||'{"slot":2}');
  SELECT data INTO STRICT replacement FROM public.household_items WHERE household_id=hid AND id='cook:2';
  receipt := public.complete_normalized_cooking(hid,gen_random_uuid(),
    jsonb_build_object('cook',replacement,'medium',0,'small',0));
  IF receipt->>'action' IS DISTINCT FROM 'complete_normalized_cooking'
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:2') THEN
    RAISE EXCEPTION 'A v2-scheduled recipe could not be completed';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: v2 planning, two actors, stale removal, retries and cooking' AS result;
