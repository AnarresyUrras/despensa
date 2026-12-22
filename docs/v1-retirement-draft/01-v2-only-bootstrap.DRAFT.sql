-- DRAFT ONLY. Not a migration file and not approved for deployment.
-- Requires completed #238 parity and verified v2 creation in the released UI.
-- Do not apply to a project containing v1/paused/missing contracts.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.household_storage_contracts IN ACCESS EXCLUSIVE MODE;

DO $gate$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.households h
    LEFT JOIN public.household_storage_contracts c ON c.household_id=h.id
    WHERE c.version IS DISTINCT FROM 2 OR c.writes_paused IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'Cannot retire v1 with incompatible or unavailable contracts; no changes made';
  END IF;
END;
$gate$;

-- Prevent future v1 contracts, not only creation through the current app.
ALTER TABLE public.household_storage_contracts
  ALTER COLUMN version SET DEFAULT 2,
  ADD CONSTRAINT household_storage_contract_no_v1 CHECK (version >= 2);

-- An older cached client must fail explicitly, without creating an orphan home.
CREATE OR REPLACE FUNCTION public.create_household(household_name text)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;
  RAISE EXCEPTION 'Please update Squiroo before creating a household' USING ERRCODE='PT426';
END;
$$;
REVOKE ALL ON FUNCTION public.create_household(text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_household(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_normalized_household(household_name text)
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

  -- The household insert trigger now creates the v2 contract directly.
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=hid AND version=2 AND NOT writes_paused
    FOR UPDATE;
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
