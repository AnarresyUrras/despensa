-- Run only against the dedicated test database. All fixtures roll back.
BEGIN;
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('pet.checked.hid',hid::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional checked unit',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'food','stock','{"id":"food","name":"Test food","unit":"Dosen","closed":10,"opened":0}');
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('pet.checked.hid')::uuid;
  rule jsonb := '{"startDate":"2026-01-01","quantity":2,"interval":1,"intervalUnit":"day","minimumStock":2,"enabled":true,"notificationsEnabled":true}';
  saved jsonb;
BEGIN
  BEGIN
    PERFORM public.save_inventory_consumption_rule_checked(hid,'food','Packungen',NULL,rule);
    RAISE EXCEPTION 'Stale displayed unit accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF EXISTS (SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Rejected write created a rule';
  END IF;
  saved := public.save_inventory_consumption_rule_checked(hid,'food','Dosen',NULL,rule);
  IF saved->>'stock_unit' IS DISTINCT FROM 'Dosen' THEN RAISE EXCEPTION 'Incorrect unit'; END IF;
  BEGIN
    PERFORM public.save_inventory_consumption_rule_checked(gen_random_uuid(),'food','Dosen',NULL,rule);
    RAISE EXCEPTION 'Foreign household accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: PET-01 checked stock unit (fixtures rolled back)' AS result;
