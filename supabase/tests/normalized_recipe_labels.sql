-- Isolated v2 recipe metadata regression; nothing persists.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  recipe_id text := gen_random_uuid()::text;
  op uuid := gen_random_uuid();
  old jsonb; current_row jsonb; req jsonb; receipt jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Fictional labels',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_build_object('id',recipe_id,'expected',NULL,'changes',
    '{"name":"Fictional labels","ingredients":[],"recipeServings":4,"recipeIngredients":[{"name":"Rice","qty":100,"unit":"g"}],"recipeSteps":["Cook"]}'::jsonb));
  SELECT data INTO old FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  IF old ? 'recipeFreezable' OR old ? 'recipeToTry' THEN RAISE EXCEPTION 'Invented label'; END IF;
  req:=jsonb_build_object('id',recipe_id,'expected',old,'changes','{"recipeToTry":true,"recipeFreezable":false}'::jsonb);
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),req||'{"changes":{"recipeToTry":"true"}}');
    RAISE EXCEPTION 'String label accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),req||'{"changes":{"recipeFreezable":0}}');
    RAISE EXCEPTION 'Numeric freezability accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt:=public.mutate_normalized_recipe(hid,op,req);
  IF public.mutate_normalized_recipe(hid,op,req) IS DISTINCT FROM receipt||'{"replayed":true}' THEN RAISE EXCEPTION 'Retry changed data'; END IF;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  IF current_row IS DISTINCT FROM old||'{"recipeToTry":true,"recipeFreezable":false}' THEN RAISE EXCEPTION 'Unrelated data changed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_build_object('id',recipe_id,'expected',current_row,'changes','{"recipeFreezable":null}'::jsonb));
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id=recipe_id;
  IF current_row IS DISTINCT FROM old||'{"recipeToTry":true,"recipeFreezable":null}' THEN RAISE EXCEPTION 'Unknown was not preserved'; END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Outsider changed labels';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid) THEN RAISE EXCEPTION 'Outsider read labels'; END IF;
  RESET ROLE;
  IF has_function_privilege('anon','public.mutate_normalized_recipe(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.mutate_normalized_recipe(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Incorrect RPC ACL'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: recipe labels, type checks, replay, isolation and unchanged metadata';
