-- Isolated PostgreSQL regression with fictional rows; no production data.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  product_id text := 'product-'||gen_random_uuid();
  loc_id text := 'loc-'||gen_random_uuid();
  requirement text := 'auto:fixture-stock';
  decision_id text := 'dismiss:'||requirement;
  stock jsonb := jsonb_build_object('id','fixture-stock','productId',product_id,'locationId',loc_id,
    'closed',1,'opened',0,'openedRemaining',null,'min',3);
  manual jsonb := '{"id":"fixture-pending","name":"Fictional oats","qty":1,"done":false}'::jsonb;
  request jsonb := jsonb_build_object('id',requirement,'hidden',true,'name','Fixture rice','qty',2);
  free_request jsonb := '{"id":"rez:fixture salt","hidden":true,"name":"Fixture salt","qty":1}'::jsonb;
  receipt jsonb;
  decision jsonb;
  restore_request jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Shopping visibility fixture',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_normalized_shopping_suggestion_visibility(hid,op,request);
    RAISE EXCEPTION 'Hide ran in a v1 household';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc_id,'location',jsonb_build_object('id',loc_id,'type','custom','customName','Fixture pantry')),
    (hid,product_id,'product',jsonb_build_object('id',product_id,'name','Fixture rice','ean','','categoryId',null,
      'defaultLocationId',loc_id,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,'fixture-stock','stock',stock),(hid,manual->>'id','shopping',manual),
    (hid,'fixture-meal','meal','{"id":"fixture-meal","name":"Fixture meal","portions":0,"ingredients":[{"name":"Fixture salt","qty":1}]}'),
    (hid,'cook:1','cook','{"id":"cook:1","slot":1,"mealId":"fixture-meal"}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_normalized_shopping_suggestion_visibility(hid,op,request);
    RAISE EXCEPTION 'Hide ran for a nonmember';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.set_normalized_shopping_suggestion_visibility(hid,op,request||'{"qty":5}'::jsonb);
    RAISE EXCEPTION 'A stale suggestion was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.set_normalized_shopping_suggestion_visibility(hid,op,request||'{"id":"fixture-pending"}'::jsonb);
    RAISE EXCEPTION 'A manual row was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.set_normalized_shopping_suggestion_visibility(hid,gen_random_uuid(),free_request);
  SELECT data INTO STRICT decision FROM public.household_items WHERE household_id=hid AND id='dismiss:rez:fixture salt';
  PERFORM public.set_normalized_shopping_suggestion_visibility(hid,gen_random_uuid(),
    jsonb_build_object('id','rez:fixture salt','hidden',false,'expected',decision));
  receipt := public.set_normalized_shopping_suggestion_visibility(hid,op,request);
  IF receipt->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',decision_id,'kind','shopping'))
    OR receipt->'hidden' IS DISTINCT FROM 'true'::jsonb
    OR public.set_normalized_shopping_suggestion_visibility(hid,op,request)
      IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected hide receipt';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SELECT data INTO STRICT decision FROM public.household_items WHERE household_id=hid AND id=decision_id;
  IF (decision->>'dismissedUntil')::bigint IS DISTINCT FROM floor(extract(epoch FROM statement_timestamp())*1000)::bigint+86400000
    OR decision->>'decisionToken' IS DISTINCT FROM op::text THEN
    RAISE EXCEPTION 'Hide did not record server expiry and operation token';
  END IF;
  restore_request := jsonb_build_object('id',requirement,'hidden',false,'expected',decision);
  PERFORM public.set_normalized_shopping_suggestion_visibility(hid,gen_random_uuid(),restore_request);
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=decision_id) THEN
    RAISE EXCEPTION 'Restore did not remove the decision';
  END IF;
  PERFORM public.set_normalized_shopping_suggestion_visibility(hid,gen_random_uuid(),request);
  BEGIN
    PERFORM public.set_normalized_shopping_suggestion_visibility(hid,gen_random_uuid(),restore_request);
    RAISE EXCEPTION 'An old restore undid a second hide';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=manual->>'id') IS DISTINCT FROM manual
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-stock') IS DISTINCT FROM stock
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.set_normalized_shopping_suggestion_visibility(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Hide altered protected records or incorrectly granted access';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 shopping suggestion visibility' AS result;
