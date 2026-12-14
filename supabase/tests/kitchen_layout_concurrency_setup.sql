-- UX-05B (#96): dedicated test project only; requires two fictional auth accounts.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  hid constant uuid := '960b0000-0000-4000-8000-000000000001';
  actor_a uuid;
  actor_b uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.households WHERE id = hid) THEN
    RAISE EXCEPTION 'Concurrency fixture already exists; inspect before retrying';
  END IF;
  SELECT id INTO STRICT actor_a FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT actor_b FROM auth.users WHERE id <> actor_a ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (hid,'UX-05B fictional concurrency fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor_a);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES (hid,actor_a,'owner'),(hid,actor_b,'member');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'cat:kitchen-race','cat','{"id":"cat:kitchen-race","name":"Fictional pantry"}'),
    (hid,'stock:kitchen-race','stock','{"id":"stock:kitchen-race","name":"Fictional rice","location":"Fictional pantry","closed":3,"opened":1,"unit":"Packungen"}');
END;
$$;
COMMIT;
SELECT 'PASS: UX-05B concurrency fixture created' AS result;
