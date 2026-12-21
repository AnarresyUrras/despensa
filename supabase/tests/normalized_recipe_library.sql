-- Isolated transaction: v2 recipe library has no physical stock side effects.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  recipe_id text := gen_random_uuid()::text;
  create_op uuid := gen_random_uuid();
  edit_op uuid := gen_random_uuid();
  delete_op uuid := gen_random_uuid();
  metadata jsonb := '{"name":"Fictional lentils","category":"Vegetarisch","ingredients":[],"recipeServings":4,"recipeIngredients":[{"name":"Lentils","qty":100,"unit":"g"}],"recipeSteps":["Cook"]}';
  recipe jsonb;
  changed jsonb;
  request jsonb;
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Fictional recipe library',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  request := jsonb_build_object('id',recipe_id,'expected',NULL,'changes',metadata);
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,create_op,request);
    RAISE EXCEPTION 'Outsider created recipe';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,create_op,request||jsonb_build_object('changes',metadata||'{"portions":9}'));
    RAISE EXCEPTION 'Inventory write accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt := public.mutate_normalized_recipe(hid,create_op,request);
  IF receipt->>'recipeId' IS DISTINCT FROM recipe_id OR receipt->'deleted' IS DISTINCT FROM 'false'::jsonb
    OR public.mutate_normalized_recipe(hid,create_op,request) IS DISTINCT FROM receipt||'{"replayed":true}' THEN
    RAISE EXCEPTION 'Invalid creation or replay receipt';
  END IF;
  SELECT data INTO recipe FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  IF recipe->'portions' IS DISTINCT FROM '0'::jsonb OR recipe->'small' IS DISTINCT FROM '0'::jsonb
    OR recipe->'recipeServings' IS DISTINCT FROM '4'::jsonb THEN
    RAISE EXCEPTION 'Unexpected creation data';
  END IF;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,edit_op,jsonb_build_object('id',recipe_id,'expected',recipe,'changes',
      '{"photoPath":"another-household/recipes/foreign.jpg"}'::jsonb));
    RAISE EXCEPTION 'Cross-household attachment accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt := public.mutate_normalized_recipe(hid,edit_op,jsonb_build_object('id',recipe_id,'expected',recipe,
    'changes','{"name":"Fictional edited lentils"}'::jsonb));
  SELECT data INTO changed FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  IF changed IS DISTINCT FROM recipe||'{"name":"Fictional edited lentils"}' THEN RAISE EXCEPTION 'Non-metadata fields changed'; END IF;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,delete_op,jsonb_build_object('id',recipe_id,'expected',recipe,'changes',NULL));
    RAISE EXCEPTION 'Stale deletion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'cook:1','cook',
    jsonb_build_object('id','cook:1','slot',1,'mealId',recipe_id,'instanceId',gen_random_uuid()));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,delete_op,jsonb_build_object('id',recipe_id,'expected',changed,'changes',NULL));
    RAISE EXCEPTION 'Planned recipe deletion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  DELETE FROM public.household_items WHERE household_id=hid AND id='cook:1';
  UPDATE public.household_items SET data=data||'{"portions":2,"small":1}'::jsonb WHERE household_id=hid AND id=recipe_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  SELECT data INTO recipe FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,delete_op,jsonb_build_object('id',recipe_id,'expected',recipe,'changes',NULL));
    RAISE EXCEPTION 'Frozen portions deleted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_build_object('id',recipe_id,'expected',recipe,
    'changes','{"category":"Eintopf"}'::jsonb));
  SELECT data INTO changed FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  IF changed IS DISTINCT FROM recipe||'{"category":"Eintopf"}' THEN RAISE EXCEPTION 'Frozen portions changed'; END IF;
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  UPDATE public.household_items SET data=data||'{"portions":0,"small":0}'::jsonb WHERE household_id=hid AND id=recipe_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  SELECT data INTO recipe FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  request := jsonb_build_object('id',recipe_id,'expected',recipe,'changes',NULL);
  receipt := public.mutate_normalized_recipe(hid,delete_op,request);
  IF receipt->'deleted' IS DISTINCT FROM 'true'::jsonb
    OR public.mutate_normalized_recipe(hid,delete_op,request) IS DISTINCT FROM receipt||'{"replayed":true}' THEN
    RAISE EXCEPTION 'Invalid deletion receipt';
  END IF;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.mutate_normalized_recipe(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected rows or RPC permissions';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 recipe metadata CRUD, replay, dependencies, and household isolation' AS result;
