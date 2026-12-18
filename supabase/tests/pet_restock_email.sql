-- PET-01: isolated test project only. No provider is contacted; all fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  other_house uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  unverified uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  receipt jsonb;
  reservation uuid;
  address text := actor::text||'@example.invalid';
  episode uuid;
BEGIN
  IF has_function_privilege('authenticated','public.finish_resend_restock(uuid,text,text)','EXECUTE')
    OR has_function_privilege('anon','public.finish_resend_restock(uuid,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.reserve_restock_email(uuid,uuid)','EXECUTE')
    OR has_function_privilege('anon','public.list_restock_email_candidates(integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.finish_restock_email(uuid,text)','EXECUTE')
    OR has_table_privilege('authenticated','public.inventory_restock_email_deliveries','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','public.inventory_restock_email_preferences','SELECT,INSERT,UPDATE,DELETE')
    OR NOT has_function_privilege('service_role','public.reserve_restock_email(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected email privileges';
  END IF;
  INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) VALUES
    (actor,'authenticated','authenticated',address,now(),now(),now()),
    (member_id,'authenticated','authenticated',member_id::text||'@example.invalid',now(),now(),now()),
    (unverified,'authenticated','authenticated',unverified::text||'@example.invalid',NULL,now(),now()),
    (outsider,'authenticated','authenticated',outsider::text||'@example.invalid',now(),now(),now());
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'Fictional email household',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner'),(hid,member_id,'member'),(hid,unverified,'member');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'food','stock','{"id":"food","name":"Fictional food","location":"Pantry","unit":"Dosen","closed":12,"opened":0}'),
    (hid,'filter','stock','{"id":"filter","name":"Fictional filter","location":"Pantry","unit":"Stück","closed":0,"opened":0}');
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences) VALUES
    (hid,'food',as_of,2,1,'day',12,'Dosen',true,true,0),
    (hid,'filter',as_of,1,1,'month',1,'Stück',true,false,0);
  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  episode := (receipt->>'episodeId')::uuid;
  PERFORM public._evaluate_inventory_restock(hid,'filter',as_of);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  IF public.get_restock_email_preference(hid) IS DISTINCT FROM '{"enabled":false,"verified":true}'::jsonb
    OR public.reserve_restock_email(hid,actor) IS NOT NULL THEN RAISE EXCEPTION 'Opt-in must default to off'; END IF;
  receipt := public.set_restock_email_preference(hid,true);
  IF receipt IS DISTINCT FROM '{"enabled":true,"verified":true}'::jsonb THEN RAISE EXCEPTION 'Opt-in failed'; END IF;
  IF public.reserve_restock_email(hid,member_id) IS NOT NULL THEN RAISE EXCEPTION 'Opt-in leaked across members'; END IF;
  PERFORM set_config('request.jwt.claim.sub',unverified::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',unverified,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.set_restock_email_preference(hid,true);
    RAISE EXCEPTION 'Unverified user opted in';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.set_restock_email_preference(hid,true);
    RAISE EXCEPTION 'Outsider opted in';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  receipt := public.reserve_restock_email(hid,actor);
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(other_house,'Other fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),outsider);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_house,outsider,'owner');
  IF public.reserve_restock_email(hid,outsider) IS NOT NULL OR public.reserve_restock_email(other_house,actor) IS NOT NULL
    THEN RAISE EXCEPTION 'Cross-household reservation'; END IF;
  reservation := (receipt->>'reservationId')::uuid;
  IF reservation IS NULL OR receipt->>'email' IS DISTINCT FROM address
    OR receipt->'items' IS DISTINCT FROM '[{"name":"Fictional food","stock":12,"unit":"Dosen","remainingDays":6,"reason":"threshold"}]'::jsonb THEN
    RAISE EXCEPTION 'Invalid digest or disabled rule included'; END IF;
  IF public.reserve_restock_email(hid,actor) IS NOT NULL THEN RAISE EXCEPTION 'Duplicate reservation'; END IF;
  IF public.finish_restock_email(reservation,'uncertain')<>1 THEN RAISE EXCEPTION 'Missing acknowledgment'; END IF;
  IF public.finish_restock_email(reservation,'sent')<>0 OR public.reserve_restock_email(hid,actor) IS NOT NULL THEN RAISE EXCEPTION 'Uncertain delivery replayed'; END IF;
  PERFORM public.set_restock_email_preference(hid,false);
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','40') WHERE household_id=hid AND id='food';
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','12') WHERE household_id=hid AND id='food';
  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  IF (receipt->>'episodeId')::uuid IS NOT DISTINCT FROM episode THEN RAISE EXCEPTION 'Episode not rearmed'; END IF;
  IF public.reserve_restock_email(hid,actor) IS NOT NULL THEN RAISE EXCEPTION 'Opted-out member reserved'; END IF;
  PERFORM public.set_restock_email_preference(hid,true);
  receipt := public.reserve_restock_email(hid,actor);
  IF receipt IS NULL THEN RAISE EXCEPTION 'New episode not deliverable'; END IF;
  IF reservation=(receipt->>'reservationId')::uuid THEN RAISE EXCEPTION 'Key reused'; END IF;
  reservation := (receipt->>'reservationId')::uuid;
  IF public.finish_resend_restock(reservation,'accepted','synthetic')<>1 THEN RAISE EXCEPTION 'Missing acceptance'; END IF;
  IF public.finish_restock_email(reservation,'sent')<>0 OR public.finish_resend_restock(reservation,'uncertain',NULL)<>0
    OR NOT EXISTS (SELECT FROM public.inventory_restock_email_deliveries WHERE reservation_id=reservation
      AND outcome='accepted' AND resend_id='synthetic') THEN RAISE EXCEPTION 'Receipt overwritten'; END IF;
  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',member_id,'role','authenticated')::text,true);
  PERFORM public.set_restock_email_preference(hid,true);
  DELETE FROM public.household_members WHERE household_id=hid AND user_id=member_id;
  IF public.reserve_restock_email(hid,member_id) IS NOT NULL OR EXISTS (SELECT 1 FROM public.inventory_restock_email_preferences WHERE household_id=hid AND user_id=member_id) THEN RAISE EXCEPTION 'Removed member retained eligibility'; END IF;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,member_id,'member');
  PERFORM public.set_restock_email_preference(hid,true);
  UPDATE public.inventory_consumption_rules SET enabled=false WHERE household_id=hid AND stock_id='food';
  IF public.reserve_restock_email(hid,member_id) IS NOT NULL THEN RAISE EXCEPTION 'Paused rule delivered'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS: PET-01 restock email preferences and reservations (fixtures rolled back)' AS result;
