-- DOMAIN-01 (#70): authenticated version discovery and receipt reconciliation.
-- No v2 write access is enabled by this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.get_household_domain_state(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  actor uuid := auth.uid();
  active_version integer;
  migration_owner xid8;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  SELECT v.domain_version, v.migration_txid INTO active_version, migration_owner
    FROM public.household_domain_versions v WHERE v.household_id = p_household_id;
  IF NOT FOUND OR active_version NOT IN (1, 2) OR migration_owner IS NOT NULL THEN
    RAISE EXCEPTION 'DOMAIN-01: household domain state unavailable' USING ERRCODE = '55000';
  END IF;
  RETURN jsonb_build_object('householdId', p_household_id, 'domainVersion', active_version);
END;
$function$;

-- A receipt is evidence of a committed operation only for the same actor,
-- household, operation ID and exact server-side request. Never return the
-- legacy result: it is not a current inventory snapshot after cutover.
-- not_found is not permission to replay or translate an old intent.
CREATE FUNCTION public.get_household_operation_status(
  p_household_id uuid, p_operation_id uuid, p_request jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  actor uuid := auth.uid();
  previous public.inventory_operations%ROWTYPE;
  domain_state jsonb;
BEGIN
  domain_state := public.get_household_domain_state(p_household_id);
  IF p_operation_id IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid operation status request' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO previous FROM public.inventory_operations o
    WHERE o.household_id = p_household_id AND o.operation_id = p_operation_id;
  IF NOT FOUND THEN
    RETURN domain_state || jsonb_build_object('operationId', p_operation_id, 'status', 'not_found');
  END IF;
  IF previous.actor_id IS DISTINCT FROM actor OR previous.request IS DISTINCT FROM p_request THEN
    RAISE EXCEPTION 'Operation identity or request mismatch' USING ERRCODE = '22023';
  END IF;
  IF previous.result IS NULL OR previous.result = 'null'::jsonb THEN
    RAISE EXCEPTION 'Operation result missing' USING ERRCODE = '55000';
  END IF;
  RETURN domain_state || jsonb_build_object('operationId', p_operation_id, 'status', 'committed');
END;
$function$;

REVOKE ALL ON FUNCTION public.get_household_domain_state(uuid),
  public.get_household_operation_status(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_household_domain_state(uuid),
  public.get_household_operation_status(uuid,uuid,jsonb) TO authenticated;
COMMIT;
