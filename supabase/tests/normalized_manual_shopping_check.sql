-- Isolated PostgreSQL regression. All fictional fixtures are rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  outside_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  reopen_op uuid := gen_random_uuid();
  item_id constant text := 'manual-shopping:fixture';
  recipe_id constant text := 'physical-manual:["rice","g"]';
  item jsonb := jsonb_build_object('id',item_id,'name','Café y té','qty',2,'note','Keep','done',false);
  recipe jsonb := jsonb_build_object('id',recipe_id,'name','Rice','qty',300,'unit','g','done',false);
  bought jsonb := '{"id":"bought:legacy:stock","name":"Flour","qty":2,"done":true,"stockId":"historical-placement"}'::jsonb;
  checked_item jsonb := item||'{"done":true}'::jsonb;
  request jsonb := jsonb_build_object('id',item_id,'expected',item,'checked',true);
  reopen jsonb := jsonb_build_object('id',item_id,'expected',checked_item,'checked',false);
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (member_id,'authenticated','authenticated',member_id||'@example.invalid'),
          (outside_id,'authenticated','authenticated',outside_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Manual shopping check fictional test',
      upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,member_id,'member');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,op,request);
    RAISE EXCEPTION 'Check ran in a v1 household';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,item_id,'shopping',item),(hid,recipe_id,'shopping',recipe),
    (hid,bought->>'id','shopping',bought);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outside_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,op,request);
    RAISE EXCEPTION 'Check ran for an outsider';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,op,
      jsonb_build_object('id',recipe_id,'expected',recipe,'checked',true));
    RAISE EXCEPTION 'Recipe shortage was marked as done';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,op,
      jsonb_build_object('id',bought->>'id','expected',bought,'checked',false));
    RAISE EXCEPTION 'Historical purchase was reopened';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,op,
      request||jsonb_build_object('expected',item||'{"qty":5}'::jsonb));
    RAISE EXCEPTION 'Stale quantity accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.set_normalized_manual_shopping_checked(hid,op,request);
  IF receipt IS DISTINCT FROM jsonb_build_object('action','set_normalized_manual_shopping_checked',
      'shoppingId',item_id,'checked',true,'replayed',false,
      'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping'))) THEN
    RAISE EXCEPTION 'Incorrect check receipt';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=item_id) IS DISTINCT FROM checked_item THEN
    RAISE EXCEPTION 'Household member did not see the check';
  END IF;
  PERFORM public.set_normalized_manual_shopping_checked(hid,reopen_op,reopen);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF public.set_normalized_manual_shopping_checked(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Replay did not return the same receipt';
  END IF;
  BEGIN
    PERFORM public.set_normalized_manual_shopping_checked(hid,gen_random_uuid(),reopen);
    RAISE EXCEPTION 'Stale checked state accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;

  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid)<>3
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=item_id) IS DISTINCT FROM item
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=recipe_id) IS DISTINCT FROM recipe
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=bought->>'id') IS DISTINCT FROM bought
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>2
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.set_normalized_manual_shopping_checked(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Check changed protected data or left an invalid ledger';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 plain shopping check/uncheck preserves purchases and other rows' AS result;
