BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.household_items DROP CONSTRAINT household_items_kind_check;
ALTER TABLE public.household_items ADD CONSTRAINT household_items_kind_check
  CHECK (kind IN ('stock','meal','log','catalog','shopping','plan','purchase','cook',
    'cat','freezer_layout','kitchen_layout','product','location','category','retailer'));

CREATE FUNCTION public._guard_normalized_storage_kind()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.kind IN ('product','location','category','retailer') AND NOT EXISTS (
    SELECT 1 FROM public.household_storage_migration_transactions m
    JOIN public.household_storage_contracts c USING (household_id)
    WHERE m.household_id = NEW.household_id AND c.writes_paused
      AND m.transaction_id = pg_current_xact_id_if_assigned()
  ) THEN
    RAISE EXCEPTION 'Normalized storage writes not enabled' USING ERRCODE = 'PT426';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_normalized_storage_kind()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ab_normalized_storage_kind_guard
  BEFORE INSERT OR UPDATE ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION public._guard_normalized_storage_kind();
COMMIT;
