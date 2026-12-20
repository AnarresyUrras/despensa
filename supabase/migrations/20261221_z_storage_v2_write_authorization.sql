-- Private transaction-scoped authorization for future validated v2 RPCs.
-- Installing this infrastructure does not enable any public writer.
BEGIN;
CREATE TABLE public.household_storage_v2_transactions (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id xid8 NOT NULL
);
ALTER TABLE public.household_storage_v2_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.household_storage_v2_transactions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public._storage_v2_write_authorized(p_household_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.household_storage_v2_transactions t
    JOIN public.household_storage_contracts c USING (household_id)
    WHERE t.household_id = p_household_id AND c.version = 2
      AND NOT c.writes_paused
      AND t.transaction_id = pg_current_xact_id_if_assigned()
  );
$$;
REVOKE ALL ON FUNCTION public._storage_v2_write_authorized(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._guard_legacy_storage_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hid uuid;
  scopes uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN scopes := ARRAY[NEW.household_id];
  ELSIF TG_OP = 'DELETE' THEN scopes := ARRAY[OLD.household_id];
  ELSE scopes := ARRAY[OLD.household_id, NEW.household_id];
  END IF;
  FOR hid IN SELECT DISTINCT x FROM unnest(scopes) AS u(x) ORDER BY x
  LOOP
    -- Serialize authorization with maintenance state changes.
    PERFORM 1 FROM public.household_storage_contracts c
      WHERE c.household_id = hid FOR SHARE;
    IF TG_TABLE_NAME = 'household_data'
      OR NOT public._storage_v2_write_authorized(hid) THEN
      PERFORM public._assert_legacy_storage_write_allowed(hid, TG_OP = 'DELETE');
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public._guard_normalized_storage_kind()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.kind IN ('product','location','category','retailer') AND NOT (
    public._storage_v2_write_authorized(NEW.household_id) OR EXISTS (
      SELECT 1 FROM public.household_storage_migration_transactions m
      JOIN public.household_storage_contracts c USING (household_id)
      WHERE m.household_id = NEW.household_id AND c.version = 1 AND c.writes_paused
        AND m.transaction_id = pg_current_xact_id_if_assigned()
    )
  ) THEN
    RAISE EXCEPTION 'Normalized storage writes not enabled' USING ERRCODE = 'PT426';
  END IF;
  IF NEW.kind IN ('cat','catalog') AND public._storage_v2_write_authorized(NEW.household_id) THEN
    RAISE EXCEPTION 'Legacy row kind not supported in v2' USING ERRCODE = 'PT426';
  END IF;
  RETURN NEW;
END;
$$;
COMMIT;
