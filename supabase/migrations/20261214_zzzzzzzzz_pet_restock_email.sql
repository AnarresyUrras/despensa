-- PET-01 (#32): opt-in and server-only delivery reservation. No mail is sent.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.inventory_restock_email_preferences (
  household_id uuid NOT NULL,
  user_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (household_id,user_id),
  FOREIGN KEY (household_id,user_id) REFERENCES public.household_members(household_id,user_id) ON DELETE CASCADE
);
ALTER TABLE public.inventory_restock_email_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_restock_email_preferences FROM PUBLIC,anon,authenticated,service_role;

-- Keep deduplication even if a member leaves and rejoins during one shortage.
-- No email address, message or provider error body is persisted here.
CREATE TABLE public.inventory_restock_email_deliveries (
  episode_id uuid NOT NULL REFERENCES public.inventory_restock_episodes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reservation_id uuid NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome text NOT NULL DEFAULT 'reserved' CHECK (outcome IN ('reserved','sent','rejected','uncertain')),
  finished_at timestamptz,
  PRIMARY KEY (episode_id,user_id),
  CHECK ((outcome='reserved') = (finished_at IS NULL))
);
CREATE INDEX restock_email_reservation ON public.inventory_restock_email_deliveries(reservation_id);
ALTER TABLE public.inventory_restock_email_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_restock_email_deliveries FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.get_restock_email_preference(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('enabled',coalesce((SELECT p.enabled FROM public.inventory_restock_email_preferences p
    WHERE p.household_id=p_household_id AND p.user_id=actor),false),
    'verified',EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL));
END;
$$;

CREATE FUNCTION public.set_restock_email_preference(p_household_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid preference' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL) THEN
    RAISE EXCEPTION 'Verified email required' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.inventory_restock_email_preferences(household_id,user_id,enabled) VALUES(p_household_id,actor,p_enabled)
    ON CONFLICT (household_id,user_id) DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp();
  RETURN public.get_restock_email_preference(p_household_id);
END;
$$;
REVOKE ALL ON FUNCTION public.get_restock_email_preference(uuid),public.set_restock_email_preference(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_restock_email_preference(uuid),public.set_restock_email_preference(uuid,boolean) TO authenticated;

-- Server-only candidate list. No address or message leaves the database here.
-- The reservation RPC rechecks all eligibility predicates and current stock.
CREATE FUNCTION public.list_restock_email_candidates(p_limit integer DEFAULT 50)
RETURNS TABLE(household_id uuid,user_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT DISTINCT p.household_id,p.user_id
  FROM public.inventory_restock_email_preferences p
  JOIN public.household_members m USING(household_id,user_id)
  JOIN auth.users u ON u.id=p.user_id
  JOIN public.inventory_restock_episodes e ON e.household_id=p.household_id
  WHERE p.enabled AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL
    AND e.resolved_on IS NULL AND e.last_evaluated_on=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date
    AND NOT EXISTS (SELECT 1 FROM public.inventory_restock_email_deliveries d WHERE d.episode_id=e.id AND d.user_id=p.user_id)
  ORDER BY p.household_id,p.user_id LIMIT least(greatest(coalesce(p_limit,50),0),100);
$$;

-- Reserve a digest before contacting a provider. The caller must commit this
-- transaction before sending. A lost response or crashed worker must NEVER
-- automatically reclaim reserved rows: delivery may already have occurred.
CREATE FUNCTION public.reserve_restock_email(p_household_id uuid,p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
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
$$;

-- Only record a terminal outcome. Repeated acknowledgements never reset a
-- reservation, including known failures. Recovery is an explicit later step.
CREATE FUNCTION public.finish_restock_email(p_reservation_id uuid,p_outcome text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed integer;
BEGIN
  IF p_reservation_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('sent','rejected','uncertain') THEN
    RAISE EXCEPTION 'Invalid delivery outcome' USING ERRCODE='22023';
  END IF;
  UPDATE public.inventory_restock_email_deliveries SET outcome=p_outcome,finished_at=clock_timestamp()
    WHERE reservation_id=p_reservation_id AND outcome='reserved';
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.list_restock_email_candidates(integer),public.reserve_restock_email(uuid,uuid),public.finish_restock_email(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_restock_email_candidates(integer),public.reserve_restock_email(uuid,uuid),public.finish_restock_email(uuid,text) TO service_role;
COMMIT;
