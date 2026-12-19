-- BUG-143: run only on a disposable migrated database with a fictional Auth user.
-- The dedicated test household and all shopping writes roll back.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $setup$
DECLARE
  actor uuid;
  household uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (household,'Fictional recipe shortages',
      upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES (household,actor,'owner');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=household;
  PERFORM set_config('normalized_shortages.hid',household::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  household uuid := current_setting('normalized_shortages.hid')::uuid;
  operation uuid := gen_random_uuid();
  beans text := 'physical-manual:["beans","g"]';
  milk text := 'physical-manual:["milk","ml"]';
  stale_row text := 'physical-manual:["rice","g"]';
  request jsonb := jsonb_build_object('entries',jsonb_build_array(
    jsonb_build_object('id',beans,'name','Beans','unit','g','qty',2000,'expected',NULL),
    jsonb_build_object('id',milk,'name','Milk','unit','ml','qty',250,'expected',NULL)));
  receipt jsonb;
  saved jsonb;
BEGIN
  receipt := public.add_normalized_recipe_shortages(household,operation,request);
  IF receipt->'records' IS DISTINCT FROM jsonb_build_array(
      jsonb_build_object('id',beans,'kind','shopping'),
      jsonb_build_object('id',milk,'kind','shopping'))
    OR public.add_normalized_recipe_shortages(household,operation,request)
      IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb) THEN
    RAISE EXCEPTION 'Unexpected shortage receipt or replay: %',receipt;
  END IF;
  SELECT data INTO STRICT saved FROM public.household_items WHERE household_id=household AND id=beans;
  IF saved IS DISTINCT FROM '{"id":"physical-manual:[\"beans\",\"g\"]","name":"Beans","qty":2000,"unit":"g","done":false}'::jsonb THEN
    RAISE EXCEPTION 'Physical shortage became a different shopping row';
  END IF;

  PERFORM public.add_normalized_recipe_shortages(household,gen_random_uuid(),
    jsonb_build_object('entries',jsonb_build_array(
      jsonb_build_object('id',beans,'name','Beans','unit','g','qty',1500,'expected',saved))));
  BEGIN
    PERFORM public.add_normalized_recipe_shortages(household,gen_random_uuid(),
      jsonb_build_object('entries',jsonb_build_array(
        jsonb_build_object('id',stale_row,'name','Rice','unit','g','qty',100,'expected',NULL),
        jsonb_build_object('id',beans,'name','Beans','unit','g','qty',3000,'expected',saved))));
    RAISE EXCEPTION 'Expected stale shopping change to be rejected';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT data->'qty' FROM public.household_items WHERE household_id=household AND id=beans)
      IS DISTINCT FROM '1500'::jsonb
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=household AND id=stale_row)
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=household AND kind<>'shopping') THEN
    RAISE EXCEPTION 'Stale batch changed the list or inventory';
  END IF;
END;
$test$;
RESET ROLE;

ROLLBACK;
SELECT 'PASS: normalized recipe shortages, update, and stale batch rollback' AS result;
