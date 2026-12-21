-- Isolated PostgreSQL regression. The fictional households are rolled back.
BEGIN;
DO $test$
DECLARE
  actor uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  second_op uuid := gen_random_uuid();
  manual_id text := 'manual-shopping:'||op;
  duplicate_id text := 'manual-shopping:'||second_op;
  shortage_id constant text := 'physical-manual:["rice","g"]';
  requisition jsonb := jsonb_build_object('id',shortage_id,'name','Rice','qty',300,'unit','g','done',false);
  prior_manual jsonb := '{"id":"prior-item","name":"Café y té","qty":2,"done":true}'::jsonb;
  payload jsonb := '{"name":"Café y té"}'::jsonb;
  receipt jsonb;
  rejected jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(actor,'authenticated','authenticated',actor||'@example.invalid'),
          (outsider,'authenticated','authenticated',outsider||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Manual shopping fictional test',upper(substr(replace(hid::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.add_normalized_manual_shopping_item(hid,op,payload);
    RAISE EXCEPTION 'Manual shopping add ran in a v1 household';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,shortage_id,'shopping',requisition),(hid,'prior-item','shopping',prior_manual);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.add_normalized_manual_shopping_item(hid,op,payload);
    RAISE EXCEPTION 'Manual shopping add ran for an outsider';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  FOR rejected IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    '{"name":" "}'::jsonb, '{"name":" tea"}'::jsonb, '{"name":5}'::jsonb, '{}'::jsonb,
    jsonb_build_object('name',repeat('x',301)), jsonb_build_object('name','x'||chr(10)||'y'),
    payload||'{"auto":true,"qty":500,"done":true}'::jsonb))
  LOOP
    BEGIN
      PERFORM public.add_normalized_manual_shopping_item(hid,op,rejected);
      RAISE EXCEPTION 'Invalid shopping item was accepted';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  END LOOP;
  receipt := public.add_normalized_manual_shopping_item(hid,op,payload);
  IF receipt IS DISTINCT FROM jsonb_build_object('action','add_normalized_manual_shopping_item',
      'shoppingId',manual_id,'replayed',false,'records',jsonb_build_array(jsonb_build_object('id',manual_id,'kind','shopping')))
    OR public.add_normalized_manual_shopping_item(hid,op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Incorrect receipt or replay';
  END IF;
  BEGIN
    PERFORM public.add_normalized_manual_shopping_item(hid,op,'{"name":"Different"}'::jsonb);
    RAISE EXCEPTION 'A changed request reused the operation ID';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  PERFORM public.add_normalized_manual_shopping_item(hid,second_op,payload);
  RESET ROLE;

  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid)<>4
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=shortage_id) IS DISTINCT FROM requisition
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='prior-item') IS DISTINCT FROM prior_manual
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=manual_id) IS DISTINCT FROM
      jsonb_build_object('id',manual_id,'name','Café y té','qty',1,'done',false)
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=duplicate_id AND kind='shopping')
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>2
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.add_normalized_manual_shopping_item(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Manual add touched other data or left an invalid ledger';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 manual shopping add is isolated and safely replayable' AS result;
