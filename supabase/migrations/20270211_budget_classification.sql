-- Add optional reporting classification to the existing household budget CAS contract.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.save_household_food_budget(
  p_household_id uuid, p_expected_revision integer, p_settings jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  old_revision integer;
  old_settings jsonb;
  entry record;
  item jsonb;
  seen text[];
  amount numeric;
  date_value text;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF p_expected_revision IS NULL OR p_expected_revision<0
    OR jsonb_typeof(p_settings) IS DISTINCT FROM 'object'
    OR NOT p_settings ?& ARRAY['monthly','mealCents','basket','waste']
    OR p_settings-ARRAY['monthly','mealCents','basket','waste','classification']<>'{}'::jsonb
    OR octet_length(p_settings::text)>262144
    OR jsonb_typeof(p_settings->'monthly') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_settings->'basket') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_settings->'waste') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_settings->'mealCents') NOT IN ('number','null')
  THEN RAISE EXCEPTION 'Invalid food budget' USING ERRCODE='22023'; END IF;

  IF p_settings ? 'classification' THEN
    IF jsonb_typeof(p_settings->'classification') IS DISTINCT FROM 'object'
      OR NOT (p_settings->'classification') ?& ARRAY['categories','expenses']
      OR (p_settings->'classification')-ARRAY['categories','expenses']<>'{}'::jsonb
      OR jsonb_typeof(p_settings->'classification'->'categories') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_settings->'classification'->'expenses') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid expense classification' USING ERRCODE='22023';
    END IF;
    FOR entry IN SELECT key,value FROM jsonb_each(p_settings->'classification'->'categories')
      UNION ALL SELECT key,value FROM jsonb_each(p_settings->'classification'->'expenses') LOOP
      IF length(entry.key) NOT BETWEEN 1 AND 1000 OR jsonb_typeof(entry.value) IS DISTINCT FROM 'string'
        OR (entry.value #>> '{}') NOT IN ('food','pets','household','other') THEN
        RAISE EXCEPTION 'Invalid expense classification entry' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END IF;

  FOR entry IN SELECT key,value FROM jsonb_each(p_settings->'monthly') LOOP
    IF entry.key !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
      OR jsonb_typeof(entry.value) IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'Invalid budget month' USING ERRCODE='22023'; END IF;
    amount := (entry.value::text)::numeric;
    IF amount<0 OR amount>999999999 OR trunc(amount)<>amount THEN
      RAISE EXCEPTION 'Invalid budget amount' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF p_settings->'mealCents'<>'null'::jsonb THEN
    amount := (p_settings->>'mealCents')::numeric;
    IF amount<0 OR amount>999999999 OR trunc(amount)<>amount THEN
      RAISE EXCEPTION 'Invalid comparable meal amount' USING ERRCODE='22023';
    END IF;
  END IF;
  IF jsonb_array_length(p_settings->'basket')>30 OR jsonb_array_length(p_settings->'waste')>500 THEN
    RAISE EXCEPTION 'Too many budget entries' USING ERRCODE='22023';
  END IF;
  seen := ARRAY[]::text[];
  FOR item IN SELECT value FROM jsonb_array_elements(p_settings->'basket') LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR NOT item ?& ARRAY['productId','name','quantity','unit']
      OR item-ARRAY['productId','name','quantity','unit']<>'{}'::jsonb
      OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR item->>'productId' !~ '^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
      OR length(btrim(item->>'name')) NOT BETWEEN 1 AND 200
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string'
      OR item->>'unit' NOT IN ('g','ml','pieces')
      OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
      OR item->>'productId'=ANY(seen)
    THEN RAISE EXCEPTION 'Invalid basket entry' USING ERRCODE='22023'; END IF;
    amount := (item->>'quantity')::numeric;
    IF amount<=0 OR amount>1000000000 OR (item->>'unit'='pieces' AND trunc(amount)<>amount) THEN
      RAISE EXCEPTION 'Invalid basket quantity' USING ERRCODE='22023';
    END IF;
    seen := array_append(seen,item->>'productId');
  END LOOP;
  seen := ARRAY[]::text[];
  FOR item IN SELECT value FROM jsonb_array_elements(p_settings->'waste') LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR NOT item ?& ARRAY['id','productId','name','quantity','unit','date']
      OR item-ARRAY['id','productId','name','quantity','unit','date']<>'{}'::jsonb
      OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
      OR item->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR item->>'productId' !~ '^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
      OR length(btrim(item->>'name')) NOT BETWEEN 1 AND 200
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string'
      OR item->>'unit' NOT IN ('g','ml','pieces')
      OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
      OR jsonb_typeof(item->'date') IS DISTINCT FROM 'string'
      OR item->>'id'=ANY(seen)
    THEN RAISE EXCEPTION 'Invalid waste entry' USING ERRCODE='22023'; END IF;
    amount := (item->>'quantity')::numeric;
    IF amount<=0 OR amount>1000000000 OR (item->>'unit'='pieces' AND trunc(amount)<>amount) THEN
      RAISE EXCEPTION 'Invalid waste quantity' USING ERRCODE='22023';
    END IF;
    date_value := item->>'date';
    IF date_value !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'Invalid waste date' USING ERRCODE='22023';
    END IF;
    IF to_char(date_value::date,'YYYY-MM-DD')<>date_value THEN
      RAISE EXCEPTION 'Invalid waste date' USING ERRCODE='22023';
    END IF;
    seen := array_append(seen,item->>'id');
  END LOOP;

  SELECT revision,settings INTO old_revision,old_settings
    FROM public.household_food_budget WHERE household_id=p_household_id FOR UPDATE;
  -- Older app versions omit classification. Preserve that sidecar on a
  -- compatible write so rolling back the frontend never deletes classifications.
  IF NOT p_settings ? 'classification' AND old_settings ? 'classification' THEN
    p_settings := jsonb_set(p_settings, '{classification}', old_settings->'classification');
  END IF;
  IF octet_length(p_settings::text)>262144 THEN
    RAISE EXCEPTION 'Invalid food budget' USING ERRCODE='22023';
  END IF;
  old_revision := coalesce(old_revision,0);
  IF old_revision<>p_expected_revision THEN
    -- A repeated identical write after loss of acknowledgement is safe.
    IF old_settings IS NOT DISTINCT FROM p_settings THEN
      RETURN jsonb_build_object('revision',old_revision,'settings',old_settings);
    END IF;
    RAISE EXCEPTION 'Budget changed; reload settings' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.household_food_budget (household_id,revision,settings)
    VALUES(p_household_id,old_revision+1,p_settings)
    ON CONFLICT(household_id) DO UPDATE SET revision=EXCLUDED.revision,settings=EXCLUDED.settings;
  RETURN jsonb_build_object('revision',old_revision+1,'settings',p_settings);
END;
$$;
REVOKE ALL ON FUNCTION public.save_household_food_budget(uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_household_food_budget(uuid,integer,jsonb) TO authenticated;
COMMIT;
