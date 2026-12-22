-- Fictional records only. Use a disposable database; fixture writes roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  legacy_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  legacy_home uuid;
  home uuid;
  invite text;
  added jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
  SELECT u,'authenticated','authenticated',u||'@example.invalid'
  FROM unnest(ARRAY[owner_id,peer_id,legacy_id,outsider_id]) u;

  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.create_normalized_household('Fictional unauthorized home');
    RAISE EXCEPTION 'Anonymous caller created a home';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',legacy_id::text,true);
  BEGIN
    PERFORM public.create_household('Fictional stale client');
    RAISE EXCEPTION 'Stale client created a home';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  legacy_home := public.create_normalized_household('Fictional existing v2 home');
  BEGIN
    PERFORM public.create_normalized_household('Duplicate home for existing member');
    RAISE EXCEPTION 'Existing household member created an extra v2 home';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.create_normalized_household('   ');
    RAISE EXCEPTION 'Empty household name was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  home := public.create_normalized_household(' Fictional normalized home ');
  IF public.get_household_storage_contract(home) IS DISTINCT FROM '{"version":2,"writesPaused":false}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.household_members WHERE household_id=home AND user_id=owner_id AND role='owner')
    OR NOT EXISTS(SELECT 1 FROM public.households WHERE id=home AND name='Fictional normalized home') THEN
    RAISE EXCEPTION 'V2 bootstrap did not atomically create its active owner scope';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=home)<>2
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=home AND kind='location'
      AND id~'^loc-[0-9a-f-]{36}$' AND data=jsonb_build_object('id',id,'type','cabinet','number',1,'customName',NULL))
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=home AND kind='location'
      AND id~'^loc-[0-9a-f-]{36}$' AND data=jsonb_build_object('id',id,'type','refrigerator','customName',NULL))
    OR EXISTS(SELECT 1 FROM public.household_data WHERE household_id=home) THEN
    RAISE EXCEPTION 'Unexpected seed records or legacy archive for new v2 household';
  END IF;
  BEGIN
    PERFORM public.create_normalized_household('Fictional normalized home');
    RAISE EXCEPTION 'A retry seeded a duplicate home';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT join_code INTO STRICT invite FROM public.households WHERE id=home;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=home) THEN
    RAISE EXCEPTION 'A nonmember could read the v2 household';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF public.join_household(lower(invite)) IS DISTINCT FROM home THEN
    RAISE EXCEPTION 'Existing invite flow failed for a v2 household';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.household_members WHERE household_id=home AND user_id=peer_id AND role='member')
    OR public.get_household_storage_contract(home) IS DISTINCT FROM '{"version":2,"writesPaused":false}'::jsonb THEN
    RAISE EXCEPTION 'Joined user did not receive the active v2 storage contract';
  END IF;
  added := public.add_normalized_manual_shopping_item(home,gen_random_uuid(),jsonb_build_object('name','Fixture shared item'));
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=home
    AND id=added->>'shoppingId' AND kind='shopping' AND data->>'name'='Fixture shared item') THEN
    RAISE EXCEPTION 'Joined peer could not add a visible v2 item';
  END IF;
  RESET ROLE;

  IF EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=home)
    OR NOT EXISTS(SELECT 1 FROM public.household_storage_contracts WHERE household_id=legacy_home AND version=2) THEN
    RAISE EXCEPTION 'V2 bootstrap leaked its transaction marker or changed a legacy household';
  END IF;
  RAISE NOTICE 'PASS: v2 bootstrap, legacy RPC blocked, and joined peer permissions';
END;
$test$;
ROLLBACK;
