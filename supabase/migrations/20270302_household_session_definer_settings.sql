-- Add the established membership session floor to direct settings and
-- client reconciliation endpoints, after the actor membership lock and
-- before underlying validation, data reads, revision replay or writes.
-- Preserve V1/no-floor compatibility and server-only daily workers.
-- No retirement, strict settings activation, or provider change.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Exact latest original 20270211_budget_classification.sql with only the session floor added.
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
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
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

-- Exact latest original 20270212_active_promotions.sql with only the session floor added.
CREATE OR REPLACE FUNCTION public.save_active_promotion(p_household_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  old_revision integer;
  old_data jsonb;
  product jsonb;
  observed date;
  starts date;
  ends date;
  size_value numeric;
  price_value numeric;
BEGIN
  IF auth.uid() IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=auth.uid() FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_storage_contracts WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR NOT p_data ?& ARRAY['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active']
    OR p_data-ARRAY['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active']<>'{}'::jsonb
    OR jsonb_typeof(p_data->'productId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'shop') IS DISTINCT FROM 'string' OR length(btrim(p_data->>'shop')) NOT BETWEEN 1 AND 120 OR lower(btrim(p_data->>'shop'))='andere'
    OR jsonb_typeof(p_data->'source') IS DISTINCT FROM 'string' OR length(btrim(p_data->>'source')) NOT BETWEEN 1 AND 300
    OR p_data->>'shop' ~ '[[:cntrl:]]' OR p_data->>'source' ~ '[[:cntrl:]]'
    OR p_data->>'shop' IS DISTINCT FROM btrim(p_data->>'shop',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR p_data->>'source' IS DISTINCT FROM btrim(p_data->>'source',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR jsonb_typeof(p_data->'unit') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'date') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'validFrom') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'validUntil') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'size') IS DISTINCT FROM 'number' OR jsonb_typeof(p_data->'amountCents') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean'
    OR p_data->>'unit' IS NULL OR p_data->>'unit' NOT IN ('g','ml','pieces')
    OR coalesce(p_data->>'date','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
    OR coalesce(p_data->>'validFrom','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
    OR coalesce(p_data->>'validUntil','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
  THEN RAISE EXCEPTION 'Invalid promotion' USING ERRCODE='22023'; END IF;
  observed:=(p_data->>'date')::date; starts:=(p_data->>'validFrom')::date; ends:=(p_data->>'validUntil')::date;
  IF starts>ends OR observed>ends OR observed>(now() AT TIME ZONE 'Europe/Berlin')::date THEN
    RAISE EXCEPTION 'Invalid promotion dates' USING ERRCODE='22023'; END IF;
  size_value:=public._inventory_number(p_data->'size',1000000000,p_data->>'unit'='pieces');
  price_value:=public._inventory_number(p_data->'amountCents',999999999,true);
  IF size_value<0.000001 OR price_value<=0 THEN RAISE EXCEPTION 'Invalid promotion quantity' USING ERRCODE='22023'; END IF;
  SELECT data INTO product FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=p_data->>'productId' FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown product' USING ERRCODE='PT409'; END IF;
  SELECT revision,data INTO old_revision,old_data FROM public.active_promotions WHERE household_id=p_household_id AND id=p_id;
  IF p_expected_revision>=0 AND old_revision=p_expected_revision+1 AND old_data IS NOT DISTINCT FROM p_data THEN RETURN old_revision; END IF;
  IF p_expected_revision IS DISTINCT FROM coalesce(old_revision,0) THEN
    RAISE EXCEPTION 'Promotion changed' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.active_promotions VALUES(p_household_id,p_id,p_data->>'productId',coalesce(old_revision,0)+1,p_data)
  ON CONFLICT(household_id,id) DO UPDATE SET data=excluded.data,revision=excluded.revision,product_id=excluded.product_id;
  RETURN coalesce(old_revision,0)+1;
END $$;

-- Exact latest original 20261223_z_storage_v2_consumption_rules.sql with only the session floor added.
CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule(p_household_id uuid, p_stock_id text, p_expected_revision uuid, p_rule jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  owns_marker boolean:=false;
  stock jsonb;
  previous public.inventory_consumption_rules%ROWTYPE;
  saved public.inventory_consumption_rules%ROWTYPE;
  anchor date;
  amount bigint;
  cadence bigint;
  cadence_unit text;
  threshold bigint;
  unit_name text;
  enabled_flag boolean;
  notification_flag boolean;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_rule) IS DISTINCT FROM 'object' OR btrim(coalesce(p_stock_id,'')) = '' THEN
    RAISE EXCEPTION 'Invalid consumption rule' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_rule->'startDate') IS DISTINCT FROM 'string'
    OR coalesce(p_rule->>'startDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR jsonb_typeof(p_rule->'enabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_rule->'notificationsEnabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_rule->'intervalUnit') IS DISTINCT FROM 'string'
    OR coalesce(p_rule->>'intervalUnit','') NOT IN ('day','week','month') THEN
    RAISE EXCEPTION 'Invalid consumption rule' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_rule) AS keys(k)
    WHERE k NOT IN ('startDate','quantity','interval','intervalUnit','minimumStock','enabled','notificationsEnabled')) THEN
    RAISE EXCEPTION 'Unknown consumption rule field' USING ERRCODE = '22023';
  END IF;
  BEGIN
    anchor := (p_rule->>'startDate')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Invalid consumption start date' USING ERRCODE = '22023';
  END;
  IF to_char(anchor,'YYYY-MM-DD') <> p_rule->>'startDate' OR anchor NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'Invalid consumption start date' USING ERRCODE = '22023';
  END IF;
  amount := public._inventory_number(p_rule->'quantity',9007199254740991,true)::bigint;
  cadence := public._inventory_number(p_rule->'interval',9007199254740991,true)::bigint;
  threshold := public._inventory_number(p_rule->'minimumStock',9007199254740991,true)::bigint;
  IF amount = 0 OR cadence = 0 THEN RAISE EXCEPTION 'Invalid consumption quantity or interval' USING ERRCODE = '22023'; END IF;
  cadence_unit := p_rule->>'intervalUnit';
  enabled_flag := (p_rule->>'enabled')::boolean;
  notification_flag := (p_rule->>'notificationsEnabled')::boolean;

  -- Same ordering as inventory workflows: household, stock, then rule.
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  unit_name := public._storage_v2_consumption_view(p_household_id,stock)->>'unit';
  IF btrim(coalesce(unit_name,'')) = '' THEN RAISE EXCEPTION 'Stock unit required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO previous FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF previous.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  -- Settle the old schedule before changing it, pausing, or rebasing the cursor.
  -- The expected revision was checked before settlement under the same locks.
  IF previous.revision IS NOT NULL THEN
    PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,as_of);
    SELECT * INTO STRICT previous FROM public.inventory_consumption_rules r
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  END IF;
  IF previous.revision IS NOT NULL AND previous.start_date = anchor AND previous.quantity = amount
    AND previous.interval_count = cadence AND previous.interval_unit = cadence_unit
    AND previous.minimum_stock = threshold AND previous.stock_unit = unit_name
    AND previous.enabled = enabled_flag AND previous.notifications_enabled = notification_flag THEN
    IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
    RETURN to_jsonb(previous);
  END IF;
  -- First save never deducts historical stock. Preserve the existing cursor on
  -- a threshold-only edit. Schedule/unit/enable changes establish a new baseline.
  INSERT INTO public.inventory_consumption_rules AS r (
    household_id, stock_id, start_date, quantity, interval_count, interval_unit,
    minimum_stock, stock_unit, enabled, notifications_enabled, processed_occurrences
  ) VALUES (
    p_household_id, p_stock_id, anchor, amount, cadence, cadence_unit,
    threshold, unit_name, enabled_flag, notification_flag,
    public._consumption_due_occurrences(anchor,cadence,cadence_unit,as_of)
  ) ON CONFLICT (household_id, stock_id) DO UPDATE SET
    revision = gen_random_uuid(), start_date = excluded.start_date, quantity = excluded.quantity,
    interval_count = excluded.interval_count, interval_unit = excluded.interval_unit,
    minimum_stock = excluded.minimum_stock, stock_unit = excluded.stock_unit,
    enabled = excluded.enabled, notifications_enabled = excluded.notifications_enabled,
    processed_occurrences = CASE
      WHEN r.start_date = excluded.start_date AND r.quantity = excluded.quantity
        AND r.interval_count = excluded.interval_count AND r.interval_unit = excluded.interval_unit
        AND r.stock_unit = excluded.stock_unit AND r.enabled = excluded.enabled
      THEN r.processed_occurrences ELSE excluded.processed_occurrences END,
    updated_at = clock_timestamp()
  RETURNING * INTO saved;
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN to_jsonb(saved);
END;
$function$;

-- Exact latest original 20261223_z_storage_v2_consumption_rules.sql with only the session floor added.
CREATE OR REPLACE FUNCTION public.delete_inventory_consumption_rule(p_household_id uuid, p_stock_id text, p_expected_revision uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  owns_marker boolean:=false;
  actual_revision uuid;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF p_expected_revision IS NULL THEN RAISE EXCEPTION 'Expected rule revision required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  SELECT r.revision INTO actual_revision FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF NOT FOUND THEN IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF; RETURN true; END IF;
  IF actual_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before deleting' USING ERRCODE = '22023';
  END IF;
  PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,
    (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date);
  DELETE FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN true;
END;
$function$;

-- Exact latest original 20270120_normalized_consumption_rule_checked_unit.sql with only the session floor added.
CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule_checked(
  p_household_id uuid, p_stock_id text, p_expected_unit text,
  p_expected_revision uuid, p_rule jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  actual_unit text;
  stock jsonb;
  contract public.household_storage_contracts%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  actual_unit := CASE WHEN contract.version=2
    THEN public._storage_v2_consumption_view(p_household_id,stock)->>'unit'
    ELSE stock->>'unit' END;
  IF btrim(coalesce(p_expected_unit,'')) = '' OR actual_unit IS DISTINCT FROM p_expected_unit THEN
    RAISE EXCEPTION 'Stock unit changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  RETURN public.save_inventory_consumption_rule(p_household_id,p_stock_id,p_expected_revision,p_rule);
END;
$$;

-- Exact latest original 20261214_zzzzzz_pet_restock_episodes.sql with only the session floor added.
CREATE OR REPLACE FUNCTION public.reconcile_inventory_consumption(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  target record;
  result_rows jsonb := '[]'::jsonb;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
  FOR target IN SELECT r.stock_id FROM public.inventory_consumption_rules r WHERE r.household_id=p_household_id ORDER BY r.stock_id LOOP
    result_rows := result_rows || jsonb_build_array(public._process_inventory_consumption_and_restock(p_household_id,target.stock_id,as_of)
      || jsonb_build_object('stockId',target.stock_id));
  END LOOP;
  RETURN result_rows;
END;
$$;

COMMIT;
