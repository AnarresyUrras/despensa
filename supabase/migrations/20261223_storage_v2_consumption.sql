BEGIN;
CREATE FUNCTION public._storage_v2_consumption_view(hid uuid, stock jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE product jsonb; location jsonb;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.household_storage_contracts WHERE household_id=hid AND version=2) THEN RETURN stock; END IF;
 SELECT data INTO STRICT product FROM public.household_items WHERE household_id=hid AND kind='product' AND id=stock->>'productId';
 SELECT data INTO STRICT location FROM public.household_items WHERE household_id=hid AND kind='location' AND id=stock->>'locationId';
 RETURN stock||jsonb_build_object('unit',product->>'stockUnit','name',product->>'name',
 'location',coalesce(location->>'customName',CASE location->>'type' WHEN 'cabinet1' THEN 'Schrank 1' WHEN 'cabinet2' THEN 'Schrank 2' WHEN 'refrigerator' THEN 'Kühlschrank' ELSE location->>'type' END));
END;
$$;
REVOKE ALL ON FUNCTION public._storage_v2_consumption_view(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public._process_inventory_consumption(p_household_id uuid, p_stock_id text, p_as_of date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  rule public.inventory_consumption_rules%ROWTYPE;
  stock jsonb;
  resolved_stock jsonb;
  due bigint;
  elapsed bigint;
  closed_count numeric;
  opened_count numeric;
  taken numeric := 0;
  taken_open numeric;
  taken_closed numeric;
  remaining numeric;
  movement jsonb := NULL;
  status_name text;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF p_household_id IS NULL OR btrim(coalesce(p_stock_id,'')) = ''
    OR p_as_of IS NULL OR p_as_of NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'Invalid consumption processing request' USING ERRCODE = '22023';
  END IF;

  -- Follow the existing household -> stock -> rule lock ordering.
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  SELECT * INTO rule FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;

  resolved_stock := public._storage_v2_consumption_view(p_household_id,stock);
  due := public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,p_as_of);
  elapsed := greatest(0,due-rule.processed_occurrences);
  closed_count := public._inventory_number(stock->'closed',max_safe,false);
  opened_count := public._inventory_number(stock->'opened',max_safe,false);
  remaining := closed_count + opened_count;
  IF remaining > max_safe THEN
    RAISE EXCEPTION 'Invalid stock total' USING ERRCODE = '22023';
  END IF;

  IF resolved_stock->>'unit' IS DISTINCT FROM rule.stock_unit THEN
    -- Never use a rule expressed in another unit. Require an explicit edit to
    -- re-enable it; do not accrue debt while the unit is incompatible.
    UPDATE public.inventory_consumption_rules r SET
      enabled = false,
      revision = CASE WHEN rule.enabled THEN gen_random_uuid() ELSE rule.revision END,
      processed_occurrences = greatest(rule.processed_occurrences,due),
      updated_at = clock_timestamp()
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id
        AND (rule.enabled OR elapsed > 0);
    status_name := 'unit_mismatch';
  ELSIF elapsed = 0 THEN
    status_name := 'not_due';
  ELSE
    IF rule.enabled THEN
      -- Numeric arithmetic avoids overflow when many large occurrences are due.
      -- Consume opened stock before closed stock, without creating negative stock.
      taken := least(remaining,elapsed::numeric * rule.quantity);
      IF taken > 0 THEN
        taken_open := least(opened_count,taken);
        taken_closed := taken-taken_open;
        stock := jsonb_set(jsonb_set(stock,'{opened}',to_jsonb(opened_count-taken_open)),
          '{closed}',to_jsonb(closed_count-taken_closed));
        IF taken_open > 0 AND opened_count-taken_open=0 THEN
          stock:=jsonb_set(stock,'{openedRemaining}','null'::jsonb);
          IF stock ? 'remainingEstimated' THEN stock:=jsonb_set(stock,'{remainingEstimated}','false'::jsonb); END IF;
        END IF;
        UPDATE public.household_items i SET data = stock, client = NULL
          WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock';
        movement := public._inventory_workflow_movement(p_household_id,
          'consumption:'||gen_random_uuid()::text,resolved_stock,'stock',taken,'out','Automatischer Verbrauch');
      END IF;
      status_name := 'processed';
    ELSE
      status_name := 'paused';
    END IF;
    -- Advance even if stock was empty. Cursor and movement commit together;
    -- repeated and concurrent runs cannot deduct the same occurrences again.
    UPDATE public.inventory_consumption_rules r SET
      processed_occurrences = due, updated_at = clock_timestamp()
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  END IF;

  RETURN jsonb_build_object('status',status_name,'consumed',taken,
    'remainingStock',remaining-taken,'processedOccurrences',greatest(rule.processed_occurrences,due),
    'needsRestock',resolved_stock->>'unit' IS NOT DISTINCT FROM rule.stock_unit
      AND remaining-taken <= rule.minimum_stock,'movement',movement);
END;
$function$;

CREATE OR REPLACE FUNCTION public._evaluate_inventory_restock(hid uuid, sid text, as_of date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  rule public.inventory_consumption_rules%ROWTYPE;
  stock jsonb;
  episode public.inventory_restock_episodes%ROWTYPE;
  reason_name text;
  created boolean := false;
BEGIN
  IF hid IS NULL OR btrim(coalesce(sid,''))='' OR as_of IS NULL
    OR as_of NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'Invalid restock evaluation' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=hid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id=hid AND i.id=sid AND i.kind='stock' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  SELECT * INTO rule FROM public.inventory_consumption_rules r
    WHERE r.household_id=hid AND r.stock_id=sid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  -- Ignore backwards evaluations, even after an episode has resolved.
  IF EXISTS (SELECT 1 FROM public.inventory_restock_episodes e WHERE e.household_id=hid AND e.stock_id=sid
      AND greatest(e.last_evaluated_on,coalesce(e.resolved_on,e.opened_on)) > as_of) THEN
    RETURN jsonb_build_object('status','stale');
  END IF;
  reason_name := public._inventory_restock_reason(rule,public._storage_v2_consumption_view(hid,stock),as_of);
  IF reason_name='pending' THEN RETURN jsonb_build_object('status','pending'); END IF;
  SELECT * INTO episode FROM public.inventory_restock_episodes e
    WHERE e.household_id=hid AND e.stock_id=sid AND e.resolved_on IS NULL FOR UPDATE;
  IF reason_name IS NULL THEN
    IF FOUND THEN UPDATE public.inventory_restock_episodes SET resolved_on=as_of,last_evaluated_on=as_of WHERE id=episode.id; END IF;
    RETURN jsonb_build_object('status','clear');
  END IF;
  IF episode.id IS NULL THEN
    INSERT INTO public.inventory_restock_episodes(household_id,stock_id,opened_on,last_evaluated_on,reason)
      VALUES(hid,sid,as_of,as_of,reason_name) RETURNING * INTO episode;
    created := true;
  ELSE
    UPDATE public.inventory_restock_episodes SET reason=reason_name,last_evaluated_on=as_of
      WHERE id=episode.id AND (reason IS DISTINCT FROM reason_name OR last_evaluated_on<>as_of);
  END IF;
  RETURN jsonb_build_object('status','active','episodeId',episode.id,'reason',reason_name,'created',created);
END;
$function$;

CREATE OR REPLACE FUNCTION public._process_inventory_consumption_and_restock(hid uuid, sid text, as_of date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE result_data jsonb; contract public.household_storage_contracts%ROWTYPE; owns_marker boolean:=false;
BEGIN
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=hid FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RETURN jsonb_build_object('status','paused'); END IF;
  IF contract.version=2 THEN
    PERFORM 1 FROM public.households WHERE id=hid FOR NO KEY UPDATE;
    IF NOT public._storage_v2_write_authorized(hid) THEN
      INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
      owns_marker:=true;
    END IF;
  END IF;
  result_data := public._process_inventory_consumption(hid,sid,as_of);
  PERFORM public._evaluate_inventory_restock(hid,sid,as_of);
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  END IF;
  RETURN result_data;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_restock_email(p_household_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '2s'
AS $function$
DECLARE
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  address text;
  reservation uuid := gen_random_uuid();
  items jsonb := '[]'::jsonb;
  target record;
  rule public.inventory_consumption_rules%ROWTYPE;
  stock jsonb;
  reason_name text;
  total numeric;
  lo integer;
  hi integer;
  mid integer;
  days_left integer;
BEGIN
  -- Same household/stock/rule order as the inventory processors. Serialize
  -- reservations and synchronize with opt-out and membership deletion.
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=p_user_id FOR KEY SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.inventory_restock_email_preferences p WHERE p.household_id=p_household_id AND p.user_id=p_user_id AND p.enabled FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT u.email INTO address FROM auth.users u WHERE u.id=p_user_id AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOR target IN SELECT e.id,e.stock_id FROM public.inventory_restock_episodes e WHERE e.household_id=p_household_id
    AND e.resolved_on IS NULL AND e.last_evaluated_on=as_of
    AND NOT EXISTS (SELECT 1 FROM public.inventory_restock_email_deliveries d WHERE d.episode_id=e.id AND d.user_id=p_user_id)
    ORDER BY e.stock_id LIMIT 100
  LOOP
    SELECT i.data INTO stock FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=target.stock_id AND i.kind='stock' FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT * INTO rule FROM public.inventory_consumption_rules r WHERE r.household_id=p_household_id AND r.stock_id=target.stock_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    stock:=public._storage_v2_consumption_view(p_household_id,stock);
    reason_name := public._inventory_restock_reason(rule,stock,as_of);
    IF reason_name IS NULL OR reason_name NOT IN ('threshold','soon') THEN CONTINUE; END IF;
    total := public._inventory_number(stock->'closed',9007199254740991,false)+public._inventory_number(stock->'opened',9007199254740991,false);
    -- Exact calendar occurrences, including monthly intervals. Binary search
    -- the first depletion day, bounded by the supported date range.
    lo := 0; hi := DATE '9999-12-31'-as_of; days_left := NULL;
    IF total=0 THEN days_left := 0;
    ELSIF (public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,as_of+hi)-rule.processed_occurrences)::numeric*rule.quantity >= total THEN
      WHILE lo < hi LOOP
        mid := lo+(hi-lo)/2;
        IF (public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,as_of+mid)-rule.processed_occurrences)::numeric*rule.quantity >= total THEN hi:=mid;
        ELSE lo:=mid+1; END IF;
      END LOOP;
      days_left:=lo;
    END IF;
    INSERT INTO public.inventory_restock_email_deliveries(episode_id,user_id,reservation_id) VALUES(target.id,p_user_id,reservation)
      ON CONFLICT (episode_id,user_id) DO NOTHING;
    IF FOUND THEN
      items:=items||jsonb_build_array(jsonb_build_object('name',left(coalesce(stock->>'name',''),200),
        'stock',total,'unit',left(rule.stock_unit,40),'remainingDays',days_left,'reason',reason_name));
    END IF;
  END LOOP;
  IF jsonb_array_length(items)=0 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('reservationId',reservation,'email',address,'items',items);
END;
$function$;
COMMIT;
