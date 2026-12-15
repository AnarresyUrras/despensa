-- PET-01 (#32): server-owned daily processing. Scheduling is a separate,
-- explicitly authorized operational step; this migration does not enable Cron.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.inventory_consumption_daily_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_on date NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  processed_households bigint NOT NULL CHECK (processed_households >= 0),
  processed_rules bigint NOT NULL CHECK (processed_rules >= 0),
  deferred_households bigint NOT NULL CHECK (deferred_households >= 0),
  failed_households bigint NOT NULL CHECK (failed_households >= 0),
  error_states jsonb NOT NULL CHECK (jsonb_typeof(error_states) = 'object')
);
ALTER TABLE public.inventory_consumption_daily_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_consumption_daily_runs FROM PUBLIC, anon, authenticated, service_role;

-- The owner (Cron's database role) is the only caller. The date comes from
-- PostgreSQL, never from a browser or request payload. No JWT is required.
CREATE FUNCTION public.run_daily_inventory_consumption()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET lock_timeout = '2s' AS $$
DECLARE
  started timestamptz := clock_timestamp();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  target record;
  rule_target record;
  household_count bigint := 0;
  rule_count bigint := 0;
  current_rule_count bigint;
  deferred_count bigint := 0;
  failed_count bigint := 0;
  error_counts jsonb := '{}'::jsonb;
  error_state text;
  run_id uuid;
BEGIN
  -- A second scheduler/manual run must not overlap. This transaction-scoped
  -- advisory lock is separate from the existing household/stock locks.
  IF NOT pg_try_advisory_xact_lock(732014, 32) THEN
    RETURN jsonb_build_object('status','already_running');
  END IF;

  FOR target IN
    SELECT DISTINCT r.household_id FROM public.inventory_consumption_rules r
    WHERE EXISTS (SELECT 1 FROM public.household_members m WHERE m.household_id=r.household_id)
    ORDER BY r.household_id
  LOOP
    -- Exception blocks are subtransactions. A failed household rolls back its
    -- stock, movements, occurrence cursors and alerts together, without
    -- discarding successful households. Never log item data or email addresses.
    BEGIN
      PERFORM 1 FROM public.households h WHERE h.id=target.household_id FOR NO KEY UPDATE NOWAIT;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.household_members m WHERE m.household_id=target.household_id) THEN
        CONTINUE;
      END IF;
      current_rule_count := 0;
      FOR rule_target IN SELECT r.stock_id FROM public.inventory_consumption_rules r
        WHERE r.household_id=target.household_id ORDER BY r.stock_id
      LOOP
        PERFORM public._process_inventory_consumption_and_restock(target.household_id,rule_target.stock_id,as_of);
        current_rule_count := current_rule_count + 1;
      END LOOP;
      household_count := household_count + 1;
      rule_count := rule_count + current_rule_count;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected OR serialization_failure THEN
        deferred_count := deferred_count + 1;
        error_state := SQLSTATE;
        error_counts := jsonb_set(error_counts,ARRAY[error_state],to_jsonb(coalesce((error_counts->>error_state)::bigint,0)+1));
      WHEN OTHERS THEN
        failed_count := failed_count + 1;
        error_state := SQLSTATE;
        error_counts := jsonb_set(error_counts,ARRAY[error_state],to_jsonb(coalesce((error_counts->>error_state)::bigint,0)+1));
    END;
  END LOOP;

  INSERT INTO public.inventory_consumption_daily_runs(run_on,started_at,finished_at,
    processed_households,processed_rules,deferred_households,failed_households,error_states)
  VALUES(as_of,started,clock_timestamp(),household_count,rule_count,deferred_count,failed_count,error_counts)
  RETURNING id INTO run_id;
  -- Limit growth of this feature's own administrative history only.
  DELETE FROM public.inventory_consumption_daily_runs WHERE finished_at < started - interval '90 days';
  RETURN jsonb_build_object('status',CASE WHEN deferred_count+failed_count=0 THEN 'completed' ELSE 'partial' END,
    'runId',run_id,'runOn',as_of,'processedHouseholds',household_count,'processedRules',rule_count,
    'deferredHouseholds',deferred_count,'failedHouseholds',failed_count,'errorStates',error_counts);
END;
$$;
REVOKE ALL ON FUNCTION public.run_daily_inventory_consumption() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
