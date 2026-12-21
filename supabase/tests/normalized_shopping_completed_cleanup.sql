-- Isolated PostgreSQL regression. All fictional fixtures are rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  plain jsonb := '{"id":"plain-completed","name":"Fictional tea","qty":1,"done":true}'::jsonb;
  recipe jsonb := jsonb_build_object('id','physical-manual:["zwiebeln, mittelgroß","Stk"]',
    'name','Zwiebeln, mittelgroß','unit','Stk','qty',2,'done',true);
  pending jsonb := '{"id":"pending","name":"Fictional oats","qty":1,"done":false}'::jsonb;
  bought jsonb := '{"id":"bought:legacy:stock","name":"Fictional bread","qty":1,"done":true,"stockId":"historical-placement"}'::jsonb;
  automatic jsonb := '{"id":"auto:fixture","name":"Fictional flour","qty":1,"done":true,"auto":true}'::jsonb;
  request jsonb := jsonb_build_object('items',jsonb_build_array(plain,recipe));
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (member_id,'authenticated','authenticated',member_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Shopping cleanup fictional test',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,member_id,'member');

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,request);
    RAISE EXCEPTION 'Cleanup ran in v1';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,plain->>'id','shopping',plain),(hid,recipe->>'id','shopping',recipe),
    (hid,pending->>'id','shopping',pending),(hid,bought->>'id','shopping',bought),
    (hid,automatic->>'id','shopping',automatic);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,request);
    RAISE EXCEPTION 'Cleanup ran for an outsider';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,
      jsonb_build_object('items',jsonb_build_array(plain,recipe||'{"qty":5}'::jsonb)));
    RAISE EXCEPTION 'Stale second item accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=plain->>'id') THEN
    RAISE EXCEPTION 'A conflicting cleanup partly deleted an item';
  END IF;
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,
      jsonb_build_object('items',jsonb_build_array(plain,bought)));
    RAISE EXCEPTION 'Purchase included in cleanup';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,
      jsonb_build_object('items',jsonb_build_array(automatic)));
    RAISE EXCEPTION 'Automatic entry included in cleanup';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,
      jsonb_build_object('items',jsonb_build_array(pending)));
    RAISE EXCEPTION 'Pending entry included in cleanup';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.clear_normalized_completed_shopping_items(hid,op,
      jsonb_build_object('items',jsonb_build_array(plain,plain)));
    RAISE EXCEPTION 'Duplicated entry included in cleanup';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  receipt := public.clear_normalized_completed_shopping_items(hid,op,request);
  IF receipt IS DISTINCT FROM jsonb_build_object('action','clear_normalized_completed_shopping_items',
      'deletedCount',2,'replayed',false,'records',jsonb_build_array(
        jsonb_build_object('id',plain->>'id','kind','shopping'),
        jsonb_build_object('id',recipe->>'id','kind','shopping'))) THEN
    RAISE EXCEPTION 'Incorrect cleanup receipt';
  END IF;
  IF public.clear_normalized_completed_shopping_items(hid,op,request)
    IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Cleanup replay did not return the same receipt';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid)<>3
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN (plain->>'id',recipe->>'id')) THEN
    RAISE EXCEPTION 'Household member did not see cleanup';
  END IF;
  RESET ROLE;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pending->>'id') IS DISTINCT FROM pending
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=bought->>'id') IS DISTINCT FROM bought
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=automatic->>'id') IS DISTINCT FROM automatic
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>1
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.clear_normalized_completed_shopping_items(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Cleanup touched protected data or left an invalid ledger';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 completed cleanup preserves pending and purchase history, and rejects stale or unauthorized writes' AS result;
