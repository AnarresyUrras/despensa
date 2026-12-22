-- Rollback-only regression for v2 freezer batches using fictional household data.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outside_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  meal_id uuid := gen_random_uuid();
  raw_id uuid := gen_random_uuid();
  clear_op uuid := gen_random_uuid();
  edit_op uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  product text := 'product-'||gen_random_uuid();
  stock_id_value text := 'stock-'||gen_random_uuid();
  d date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  input jsonb;
  expected jsonb;
  raw_before jsonb;
  raw_edit jsonb;
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outside_id,'authenticated','authenticated',outside_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Fictional freezer batch',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','cabinet','number',2,'customName',NULL)),
    (hid,product,'product',jsonb_build_object('id',product,'name','Fixture beans','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','cans','packSize',400,'packUnit','g')),
    (hid,stock_id_value,'stock',jsonb_build_object('id',stock_id_value,'productId',product,
      'locationId',loc,'closed',3,'opened',0,'min',1));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  input := jsonb_build_object('meal',jsonb_build_object('id',meal_id,'name','Fixture soup','date',d::text,'portions',3,'small',0,
    'location','Großer Gefrierschrank','box','','category','', 'photoPath','','pdfPath','','recipeUrl','','recipeText','Keep the recipe',
    'ingredients',jsonb_build_array(jsonb_build_object('name','Fixture beans','qty',1,'stockId',stock_id_value,'productId',product))));
  PERFORM set_config('request.jwt.claim.sub',outside_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_normalized_freezer_batch(hid,meal_id,input);
    RAISE EXCEPTION 'A nonmember could create the freezer batch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.create_normalized_freezer_batch(hid,meal_id,jsonb_set(input,'{meal,box}','"freezer-box:missing"'::jsonb));
    RAISE EXCEPTION 'A missing freezer box was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.create_normalized_freezer_batch(hid,meal_id,jsonb_set(input,'{meal,photoPath}',to_jsonb(gen_random_uuid()||'/recipes/'||gen_random_uuid()||'.png')));
    RAISE EXCEPTION 'A foreign attachment path was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt := public.create_normalized_freezer_batch(hid,meal_id,input);
  IF receipt->>'action' IS DISTINCT FROM 'create_normalized_freezer_batch'
    OR receipt->>'mealId' IS DISTINCT FROM meal_id::text OR jsonb_array_length(receipt->'records')<>4
    OR public.create_normalized_freezer_batch(hid,meal_id,input) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected new-batch receipt: %',receipt;
  END IF;
  PERFORM public.create_normalized_freezer_batch(hid,raw_id,jsonb_build_object('meal',
    (input->'meal')||jsonb_build_object('id',raw_id,'name','Fixture frozen ingredient','freezerItemType','ingredient',
      'ingredients','[]'::jsonb,'recipeText','')));
  RESET ROLE;

  SELECT data INTO STRICT expected FROM public.household_items WHERE household_id=hid AND id=meal_id::text;
  IF expected->'portions' IS DISTINCT FROM '3'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=stock_id_value) IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Creation changed freezer or pantry counts incorrectly';
  END IF;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'plan:'||(d+1),'plan',jsonb_build_object('id','plan:'||(d+1),'date',(d+1)::text,
      'mealId',meal_id,'mealName','Fixture soup','portions',1,'done',false)),
    (hid,'plan:'||(d-1),'plan',jsonb_build_object('id','plan:'||(d-1),'date',(d-1)::text,
      'mealId',meal_id,'mealName','Fixture soup','portions',1,'done',true));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.clear_normalized_freezer_batch(hid,clear_op,jsonb_build_object('id',meal_id,'expected',expected));
    RAISE EXCEPTION 'A reserved batch was cleared';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),jsonb_build_object(
    'date',(d+1)::text,'mealId',NULL,'portions',NULL,'expected',(SELECT data FROM public.household_items
      WHERE household_id=hid AND id='plan:'||(d+1))));

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  BEGIN
    PERFORM public.clear_normalized_freezer_batch(hid,clear_op,
      jsonb_build_object('id',meal_id,'expected',expected||'{"portions":1}'));
    RAISE EXCEPTION 'A stale batch was cleared';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.clear_normalized_freezer_batch(hid,clear_op,jsonb_build_object('id',meal_id,'expected',expected));
  IF receipt->'quantity' IS DISTINCT FROM '3'::jsonb
    OR public.clear_normalized_freezer_batch(hid,clear_op,jsonb_build_object('id',meal_id,'expected',expected))
      IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=meal_id::text)
      IS DISTINCT FROM expected||'{"portions":0,"small":0,"box":""}'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid
      AND id IN ('plan:'||(d-1),'op:'||clear_op,raw_id::text))<>3 THEN
    RAISE EXCEPTION 'Clear changed recipe metadata, other food or history';
  END IF;

  SELECT data INTO STRICT raw_before FROM public.household_items WHERE household_id=hid AND id=raw_id::text;
  raw_edit := jsonb_build_object('id',raw_id,'expected',raw_before,'changes',
    jsonb_build_object('name','Renamed ingredient','date',d::text,'category','Other','freezerItemType','ingredient'));
  receipt := public.edit_normalized_freezer_ingredient(hid,edit_op,raw_edit);
  IF public.edit_normalized_freezer_ingredient(hid,edit_op,raw_edit) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=raw_id::text)
      IS DISTINCT FROM raw_before||(raw_edit->'changes') THEN
    RAISE EXCEPTION 'Editing metadata changed non-editable fields';
  END IF;
  BEGIN
    PERFORM public.edit_normalized_freezer_ingredient(hid,gen_random_uuid(),raw_edit);
    RAISE EXCEPTION 'A stale ingredient edit was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 freezer batch create, clear and metadata edit';
END;
$test$;
ROLLBACK;
