-- FREEZER-02 (#91): dedicated test project ONLY. All fixtures roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('freezer91.hid', hid::text, true);
  PERFORM set_config('freezer91.other_hid', other_hid::text, true);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'FREEZER-02 fictional fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'FREEZER-02 isolated fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (other_hid,'freezer-layout:other91','freezer_layout',
     '{"id":"freezer-layout:other91","name":"Other freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:other91","name":"Other","level":0,"row":0,"column":0}]}');
END;
$$;

CREATE FUNCTION pg_temp.freezer91_payload(p_id text,p_kind text,p_expected jsonb,p_next jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('changes',jsonb_build_array(jsonb_build_object(
    'id',p_id,'kind',p_kind,'expected',p_expected,'next',p_next)));
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('freezer91.hid')::uuid;
  other_hid uuid := current_setting('freezer91.other_hid')::uuid;
  lid constant text := 'freezer-layout:test91';
  original jsonb := '{"id":"freezer-layout:test91","name":"Test freezer","levels":2,"rows":1,"columns":3,"compartments":[{"id":"freezer-box:a91","name":"Box A","level":0,"row":0,"column":0},{"id":"freezer-box:b91","name":"Box B","level":0,"row":0,"column":1},{"id":"freezer-box:c91","name":"Box C","level":0,"row":0,"column":2},{"id":"freezer-box:d91","name":"Box D","level":1,"row":0,"column":0},{"id":"freezer-box:e91","name":"Box E","level":1,"row":0,"column":1},{"id":"freezer-box:f91","name":"Box F","level":1,"row":0,"column":2}]}';
  sparse jsonb;
  next_layout jsonb;
  malformed jsonb;
  actual jsonb;
  receipt jsonb;
  op uuid := gen_random_uuid();
  meal jsonb := '{"id":"meal-test91","name":"Fictional soup","date":"2026-01-01","portions":3,"small":1,"location":"Test freezer","box":"freezer-box:a91","ingredients":[]}';
  empty_recipe jsonb := '{"id":"empty-test91","name":"Fictional empty recipe","date":"2026-01-01","portions":0,"small":0,"location":"Test freezer","box":"freezer-box:b91","ingredients":[]}';
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unexpected test identity'; END IF;
  PERFORM public.apply_household_mutation(hid,gen_random_uuid(),pg_temp.freezer91_payload(lid,'freezer_layout',NULL,original));
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'meal-test91','meal',meal),(hid,'empty-test91','meal',empty_recipe);

  -- Remove only the middle upper box, keeping dimensions and coordinates.
  sparse := jsonb_set(original,'{compartments}',(original->'compartments') - 1);
  receipt := public.apply_household_mutation(hid,op,pg_temp.freezer91_payload(lid,'freezer_layout',original,sparse));
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Invalid first receipt'; END IF;
  receipt := public.apply_household_mutation(hid,op,pg_temp.freezer91_payload(lid,'freezer_layout',original,sparse));
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Retry did not replay'; END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id=lid;
  IF actual IS DISTINCT FROM sparse THEN RAISE EXCEPTION 'Sparse layout did not persist unchanged'; END IF;
  RAISE NOTICE 'PASS: two upper baskets, three lower boxes, stable coordinates and idempotent retry';

  BEGIN
    PERFORM public.apply_household_mutation(hid,gen_random_uuid(),pg_temp.freezer91_payload(lid,'freezer_layout',original,sparse));
    RAISE EXCEPTION 'Stale layout mutation accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  -- All geometry and uniqueness checks must still reject malformed data.
  FOREACH malformed IN ARRAY ARRAY[
    jsonb_set(sparse,'{compartments,1,id}','"freezer-box:a91"'),
    jsonb_set(sparse,'{compartments,1,column}','0'),
    jsonb_set(sparse,'{compartments,1,column}','3'),
    jsonb_set(sparse,'{compartments,1,row}','0.5'),
    jsonb_set(sparse,'{levels}','11'),
    jsonb_set(sparse,'{compartments,1,id}','"invalid"')
  ] LOOP
    BEGIN
      PERFORM public.apply_household_mutation(hid,gen_random_uuid(),pg_temp.freezer91_payload(lid,'freezer_layout',sparse,malformed));
      RAISE EXCEPTION 'Malformed layout accepted: %', malformed;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  END LOOP;
  RAISE NOTICE 'PASS: malformed positions, dimensions and identities rejected';

  -- An occupied primary box cannot be removed without shrinking dimensions.
  next_layout := jsonb_set(sparse,'{compartments}',(sparse->'compartments') - 0);
  BEGIN
    PERFORM public.apply_household_mutation(hid,gen_random_uuid(),pg_temp.freezer91_payload(lid,'freezer_layout',sparse,next_layout));
    RAISE EXCEPTION 'Occupied primary box removal accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  -- Move one small portion to a second box, then protect that secondary box.
  PERFORM public.transfer_meal_portions(hid,gen_random_uuid(),jsonb_build_object(
    'id','meal-test91','expectedLocations','[{"location":"Test freezer","box":"freezer-box:a91","medium":2,"small":1}]'::jsonb,
    'source','{"location":"Test freezer","box":"freezer-box:a91"}'::jsonb,
    'destination','{"location":"Test freezer","box":"freezer-box:c91"}'::jsonb,'medium',0,'small',1));
  next_layout := jsonb_set(sparse,'{compartments}',(sparse->'compartments') - 1);
  BEGIN
    UPDATE public.household_items SET data=next_layout WHERE household_id=hid AND id=lid;
    RAISE EXCEPTION 'Occupied secondary box removal accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RAISE NOTICE 'PASS: occupied primary and secondary compartments protected';

  -- Neither a removed ID nor another household's ID is a valid destination.
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal-test91';
  BEGIN
    PERFORM public.transfer_meal_portions(hid,gen_random_uuid(),jsonb_build_object(
      'id','meal-test91','expectedLocations',actual->'portionLocations',
      'source','{"location":"Test freezer","box":"freezer-box:a91"}'::jsonb,
      'destination','{"location":"Test freezer","box":"freezer-box:b91"}'::jsonb,'medium',1,'small',0));
    RAISE EXCEPTION 'Transfer to inactive position accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.transfer_meal_portions(hid,gen_random_uuid(),jsonb_build_object(
      'id','meal-test91','expectedLocations',actual->'portionLocations',
      'source','{"location":"Test freezer","box":"freezer-box:a91"}'::jsonb,
      'destination','{"location":"Other freezer","box":"freezer-box:other91"}'::jsonb,'medium',1,'small',0));
    RAISE EXCEPTION 'Cross-household transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='meal-test91') IS DISTINCT FROM actual THEN
    RAISE EXCEPTION 'Rejected transfer changed inventory';
  END IF;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=other_hid) THEN RAISE EXCEPTION 'Cross-household read exposed'; END IF;

  -- A reactivated position gets a fresh ID. Old empty recipes cannot refill it.
  next_layout := jsonb_set(sparse,'{compartments}',(sparse->'compartments') ||
    '[{"id":"freezer-box:new91","name":"New basket","level":0,"row":0,"column":1}]'::jsonb);
  PERFORM public.apply_household_mutation(hid,gen_random_uuid(),pg_temp.freezer91_payload(lid,'freezer_layout',sparse,next_layout));
  BEGIN
    PERFORM public.adjust_inventory_quantity(hid,gen_random_uuid(),'empty-test91','M',1);
    RAISE EXCEPTION 'Stale recipe refilled removed compartment';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='empty-test91') IS DISTINCT FROM empty_recipe THEN
    RAISE EXCEPTION 'Rejected refill changed empty recipe';
  END IF;
  RAISE NOTICE 'PASS: unavailable targets, household isolation and stale recipe protection';

  -- A configured freezer can have a completely empty grid.
  PERFORM public.apply_household_mutation(hid,gen_random_uuid(),pg_temp.freezer91_payload('freezer-layout:empty91','freezer_layout',NULL,
    '{"id":"freezer-layout:empty91","name":"No baskets","levels":2,"rows":1,"columns":3,"compartments":[]}'::jsonb));
  RAISE NOTICE 'PASS: completely empty grid accepted';
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: FREEZER-02 database integrity (fixtures rolled back)' AS result;
