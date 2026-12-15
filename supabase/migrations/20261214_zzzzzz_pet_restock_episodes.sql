-- PET-01 (#32): persistent household restock episodes. No mail or Cron yet.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.inventory_restock_episodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  stock_id text NOT NULL,
  opened_on date NOT NULL,
  last_evaluated_on date NOT NULL,
  reason text NOT NULL CHECK (reason IN ('threshold','soon')),
  resolved_on date,
  CHECK (last_evaluated_on >= opened_on),
  CHECK (resolved_on IS NULL OR resolved_on >= opened_on),
  FOREIGN KEY (household_id,stock_id) REFERENCES public.inventory_consumption_rules(household_id,stock_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX inventory_restock_one_active
  ON public.inventory_restock_episodes(household_id,stock_id) WHERE resolved_on IS NULL;
CREATE INDEX inventory_restock_episode_rule ON public.inventory_restock_episodes(household_id,stock_id);
ALTER TABLE public.inventory_restock_episodes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_restock_episodes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.inventory_restock_episodes TO authenticated;
CREATE POLICY restock_episodes_read ON public.inventory_restock_episodes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.household_members m
    WHERE m.household_id=inventory_restock_episodes.household_id AND m.user_id=auth.uid()));

-- Seven calendar days is the MVP early-warning window. Compare actual scheduled
-- occurrences, not an average daily rate (especially for monthly rules).
CREATE FUNCTION public._inventory_restock_reason(
  rule public.inventory_consumption_rules, stock jsonb, as_of date
) RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  total numeric;
  due bigint;
  upcoming bigint;
BEGIN
  IF NOT rule.enabled OR NOT rule.notifications_enabled
    OR stock->>'unit' IS DISTINCT FROM rule.stock_unit THEN RETURN NULL; END IF;
  due := public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,as_of);
  IF rule.processed_occurrences <> due THEN RETURN 'pending'; END IF;
  total := public._inventory_number(stock->'closed',9007199254740991,false)
    + public._inventory_number(stock->'opened',9007199254740991,false);
  IF total > 9007199254740991 THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
  IF total <= rule.minimum_stock THEN RETURN 'threshold'; END IF;
  upcoming := public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,
    least(as_of + 7, DATE '9999-12-31')) - due;
  IF upcoming::numeric * rule.quantity >= total THEN RETURN 'soon'; END IF;
  RETURN NULL;
END;
$$;

-- Use the same household -> stock -> rule order as consumption. One continuous
-- shortage is one episode, including escalation from 'soon' to 'threshold'.
CREATE FUNCTION public._evaluate_inventory_restock(hid uuid, sid text, as_of date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  reason_name := public._inventory_restock_reason(rule,stock,as_of);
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
$$;

-- Rearm even if a replenishment is followed by a new shortage between daily
-- runs. A small refill which is still within the warning window is not recovery.
-- The existing BEFORE stock guard holds the household lock and settles/rejects
-- pending consumption before a positive stock change can reach this trigger.
CREATE FUNCTION public._resolve_restock_after_refill()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rule public.inventory_consumption_rules%ROWTYPE;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF OLD.kind <> 'stock' OR NEW.kind <> 'stock' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes e WHERE e.household_id=NEW.household_id
    AND e.stock_id=NEW.id AND e.resolved_on IS NULL) THEN RETURN NEW; END IF;
  IF public._inventory_number(NEW.data->'closed',9007199254740991,false)+public._inventory_number(NEW.data->'opened',9007199254740991,false)
    <= public._inventory_number(OLD.data->'closed',9007199254740991,false)+public._inventory_number(OLD.data->'opened',9007199254740991,false) THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM public.inventory_consumption_rules r WHERE r.household_id=NEW.household_id AND r.stock_id=NEW.id;
  IF FOUND AND public._inventory_restock_reason(rule,NEW.data,as_of) IS NULL THEN
    UPDATE public.inventory_restock_episodes SET resolved_on=greatest(as_of,last_evaluated_on),
      last_evaluated_on=greatest(as_of,last_evaluated_on)
      WHERE household_id=NEW.household_id AND stock_id=NEW.id AND resolved_on IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER zz_pet_restock_refill AFTER UPDATE ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION public._resolve_restock_after_refill();

-- Do not leave an active episode deliverable after a pause or opt-out.
CREATE FUNCTION public._resolve_disabled_restock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT NEW.enabled OR NOT NEW.notifications_enabled THEN
    UPDATE public.inventory_restock_episodes SET
      resolved_on=greatest((statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date,last_evaluated_on),
      last_evaluated_on=greatest((statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date,last_evaluated_on)
      WHERE household_id=NEW.household_id AND stock_id=NEW.stock_id AND resolved_on IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pet_restock_disabled AFTER UPDATE OF enabled,notifications_enabled ON public.inventory_consumption_rules
  FOR EACH ROW EXECUTE FUNCTION public._resolve_disabled_restock();

-- Shared entry point for future Cron and existing authenticated catch-up.
-- No additional stock writes or changes to the existing reconciliation receipt.
CREATE FUNCTION public._process_inventory_consumption_and_restock(hid uuid,sid text,as_of date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result_data jsonb;
BEGIN
  result_data := public._process_inventory_consumption(hid,sid,as_of);
  PERFORM public._evaluate_inventory_restock(hid,sid,as_of);
  RETURN result_data;
END;
$$;
REVOKE ALL ON FUNCTION public._inventory_restock_reason(public.inventory_consumption_rules,jsonb,date),
  public._evaluate_inventory_restock(uuid,text,date),public._resolve_restock_after_refill(),
  public._resolve_disabled_restock(),public._process_inventory_consumption_and_restock(uuid,text,date)
  FROM PUBLIC,anon,authenticated,service_role;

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
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
  FOR target IN SELECT r.stock_id FROM public.inventory_consumption_rules r WHERE r.household_id=p_household_id ORDER BY r.stock_id LOOP
    result_rows := result_rows || jsonb_build_array(public._process_inventory_consumption_and_restock(p_household_id,target.stock_id,as_of)
      || jsonb_build_object('stockId',target.stock_id));
  END LOOP;
  RETURN result_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_inventory_consumption(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_inventory_consumption(uuid) TO authenticated;
COMMIT;
