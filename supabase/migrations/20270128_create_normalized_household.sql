-- Optional bootstrap for new v2 households only. The existing create/join
-- functions and the v1 default of the household trigger remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.create_normalized_household(household_name text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  requested_name text := btrim(household_name);
  hid uuid;
  pantry text := 'loc-'||gen_random_uuid();
  fridge text := 'loc-'||gen_random_uuid();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;
  IF requested_name IS NULL OR char_length(requested_name) NOT BETWEEN 1 AND 120
    OR requested_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid household name' USING ERRCODE='22023';
  END IF;

  -- This setup screen is for users without a household. Serialize attempts
  -- from multiple tabs so a lost response cannot create a second v2 home.
  PERFORM pg_advisory_xact_lock(hashtextextended('normalized-household-bootstrap:'||actor,0));
  IF EXISTS(SELECT 1 FROM public.household_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'This account already has a household; reload to open it' USING ERRCODE='PT409';
  END IF;

  INSERT INTO public.households(name,created_by) VALUES(requested_name,actor) RETURNING id INTO hid;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');

  UPDATE public.household_storage_contracts
    SET version=2 WHERE household_id=hid AND version=1 AND NOT writes_paused;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'New household storage contract unavailable' USING ERRCODE='PT426';
  END IF;

  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,pantry,'location',jsonb_build_object('id',pantry,'type','cabinet','number',1,'customName',NULL)),
    (hid,fridge,'location',jsonb_build_object('id',fridge,'type','refrigerator','customName',NULL));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  RETURN hid;
END;
$$;

REVOKE ALL ON FUNCTION public.create_normalized_household(text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_normalized_household(text) TO authenticated;
COMMIT;
