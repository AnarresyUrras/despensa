-- RECIPE-02 (#78): run ONLY on a dedicated test database with a test auth user.
-- All fictional household records and operation ledger entries roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('cook78.hid', hid::text, true);
  PERFORM set_config('cook78.foreign_hid', foreign_hid::text, true);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional recipe fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign recipe fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'fictional-stock','stock','{"id":"fictional-stock","name":"Rice","location":"Pantry","closed":3,"opened":1,"unit":"Packungen"}'),
    (hid,'fictional-meal','meal','{"id":"fictional-meal","name":"Soup","date":"2026-01-01","portions":4,"small":1,"location":"Freezer","recipeText":"Keep notes","pdfPath":"fixture/pdf","photoPath":"fixture/photo","ingredients":[{"stockId":"fictional-stock","name":"Rice","qty":2}]}');
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('cook78.hid')::uuid;
  foreign_hid uuid := current_setting('cook78.foreign_hid')::uuid;
  details jsonb := '{"recipeServings":6,"recipeSteps":["Chop","Cook"],"recipeIngredients":[{"name":"Tomatoes","qty":500,"unit":"g"},{"name":"Salt","qty":null,"unit":""},{"name":"Oil","qty":"1–2","unit":"EL"}]}';
  expected jsonb := '{"portions":4,"small":1,"recipeServings":null,"recipeSteps":[],"recipeIngredients":[]}';
  request jsonb;
  original jsonb;
  actual jsonb;
  other_before jsonb;
  receipt jsonb;
  invalid_details jsonb;
  op uuid := gen_random_uuid();
  new_recipe jsonb;
BEGIN
  SELECT data INTO STRICT original FROM public.household_items WHERE household_id=hid AND id='fictional-meal';
  SELECT jsonb_agg(data ORDER BY id) INTO other_before FROM public.household_items WHERE household_id=hid AND id<>'fictional-meal';
  request := jsonb_build_object('id','fictional-meal','kind','meal','expected',expected,'changes',details);
  receipt := public.edit_inventory_item(hid,op,request);
  IF receipt->'records' IS DISTINCT FROM '[{"id":"fictional-meal","kind":"meal"}]'::jsonb THEN RAISE EXCEPTION 'Unexpected recipe edit receipt'; END IF;
  receipt := public.edit_inventory_item(hid,op,request);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Recipe retry did not replay'; END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fictional-meal';
  IF actual IS DISTINCT FROM original || details THEN RAISE EXCEPTION 'Recipe edit changed other fields'; END IF;
  RAISE NOTICE 'PASS: legacy edit, metadata, attachments, idempotency';

  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale recipe edit accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM public.edit_inventory_item(foreign_hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Foreign recipe edit accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS: stale edit and foreign household rejected';

  expected := '{"portions":4,"small":1}'::jsonb || details;
  FOR invalid_details IN SELECT value FROM jsonb_array_elements('[{"recipeServings":0},{"recipeServings":1.5},{"recipeServings":"6"},{"recipeSteps":[" "]},{"recipeSteps":"text"},{"recipeIngredients":[{"name":"Salt","qty":-1,"unit":"g"}]},{"recipeIngredients":[{"name":"Salt","unit":"g"}]}]'::jsonb) LOOP
    BEGIN
      PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object('id','fictional-meal','kind','meal','expected',expected,'changes',invalid_details));
      RAISE EXCEPTION 'Malformed recipe accepted: %', invalid_details;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
  END LOOP;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fictional-meal';
  IF actual IS DISTINCT FROM original || details THEN RAISE EXCEPTION 'Rejected write changed recipe'; END IF;
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object('id','fictional-meal','kind','meal','expected',expected,'changes','{"recipeServings":null,"recipeSteps":[],"recipeIngredients":[]}'::jsonb));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fictional-meal';
  IF actual IS DISTINCT FROM original || '{"recipeServings":null,"recipeSteps":[],"recipeIngredients":[]}'::jsonb THEN RAISE EXCEPTION 'Clearing metadata failed'; END IF;
  IF other_before IS DISTINCT FROM (SELECT jsonb_agg(data ORDER BY id) FROM public.household_items WHERE household_id=hid AND id<>'fictional-meal') THEN RAISE EXCEPTION 'Recipe edits changed inventory'; END IF;
  RAISE NOTICE 'PASS: invalid metadata rejected; clearing preserves stock and portions';

  new_recipe := original || details || '{"id":"fictional-new","portions":0,"small":0,"ingredients":[]}'::jsonb;
  BEGIN
    PERFORM public.apply_household_mutation(hid,gen_random_uuid(),jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('id','fictional-new','kind','meal','expected',NULL,'next',new_recipe || '{"recipeServings":-1}'::jsonb))));
    RAISE EXCEPTION 'Malformed generic recipe creation accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  PERFORM public.apply_household_mutation(hid,gen_random_uuid(),jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('id','fictional-new','kind','meal','expected',NULL,'next',new_recipe))));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fictional-new';
  IF actual IS DISTINCT FROM new_recipe THEN RAISE EXCEPTION 'Structured recipe creation failed'; END IF;
  RAISE NOTICE 'PASS: new recipe with zero inventory portions';
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: RECIPE-02 structured recipe persistence (fixtures rolled back)' AS result;
