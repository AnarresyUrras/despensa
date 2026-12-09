-- DB-03 (#8): complete a due meal plan in one database transaction.
-- Additive migration; no existing rows are changed by applying it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.complete_meal_plan(
  p_household_id uuid,
  p_plan_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor uuid := auth.uid();
  plan_data jsonb;
  meal_data jsonb;
  meal_id text;
  plan_date date;
  wanted numeric;
  total numeric;
  small numeric;
  taken numeric := 0;
  taken_small numeric;
  movement_id text;
  completion jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor
    FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  IF p_plan_id IS NULL OR btrim(p_plan_id) = '' THEN
    RAISE EXCEPTION 'Invalid plan ID' USING ERRCODE = '22023';
  END IF;

  -- Lock the current plan first. A concurrent call waits and sees done=true.
  SELECT i.data INTO plan_data FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_plan_id AND i.kind = 'plan'
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing', 'meal_id', NULL, 'movement_id', NULL, 'shortfall', NULL);
  END IF;
  IF jsonb_typeof(plan_data->'done') IS DISTINCT FROM 'boolean'
     OR plan_data->>'id' IS DISTINCT FROM p_plan_id
     OR jsonb_typeof(plan_data->'mealId') IS DISTINCT FROM 'string'
     OR btrim(plan_data->>'mealId') = '' THEN
    RAISE EXCEPTION 'Invalid stored meal plan' USING ERRCODE = '22023';
  END IF;
  meal_id := plan_data->>'mealId';
  IF (plan_data->>'done')::boolean THEN
    -- Also support old completed plans, which have no completion metadata.
    RETURN jsonb_build_object('status', 'already_completed', 'meal_id', meal_id,
      'movement_id', plan_data#>>'{completion,movementId}',
      'shortfall', plan_data#>'{completion,shortfall}');
  END IF;
  IF jsonb_typeof(plan_data->'date') IS DISTINCT FROM 'string'
     OR plan_data->>'date' !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid stored plan date' USING ERRCODE = '22023';
  END IF;
  plan_date := (plan_data->>'date')::date;
  -- This household uses Berlin calendar days, including daylight saving time.
  IF plan_date >= (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date THEN
    RETURN jsonb_build_object('status', 'not_due', 'meal_id', NULL, 'movement_id', NULL, 'shortfall', NULL);
  END IF;
  IF jsonb_typeof(plan_data->'portions') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Invalid planned quantity' USING ERRCODE = '22023';
  END IF;
  wanted := (plan_data->>'portions')::numeric;
  IF wanted <= 0 OR trunc(wanted) <> wanted OR wanted > 9007199254740991 THEN
    RAISE EXCEPTION 'Invalid planned quantity' USING ERRCODE = '22023';
  END IF;

  -- Read the actual server quantity, not the client's cached copy.
  SELECT i.data INTO meal_data FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = meal_id AND i.kind = 'meal'
    FOR UPDATE;
  IF FOUND THEN
    IF jsonb_typeof(meal_data->'portions') IS DISTINCT FROM 'number'
       OR (meal_data ? 'small' AND jsonb_typeof(meal_data->'small') IS DISTINCT FROM 'number') THEN
      RAISE EXCEPTION 'Invalid stored portion quantities' USING ERRCODE = '22023';
    END IF;
    total := (meal_data->>'portions')::numeric;
    small := coalesce((meal_data->>'small')::numeric, 0);
    IF total < 0 OR small < 0 OR small > total OR trunc(total) <> total
       OR trunc(small) <> small OR total > 9007199254740991 THEN
      RAISE EXCEPTION 'Invalid stored portion quantities' USING ERRCODE = '22023';
    END IF;
    -- Preserve the existing partial-consumption rule; never go below zero.
    taken := least(wanted, total);
    taken_small := greatest(0, taken - (total - small));
    IF taken > 0 THEN
      meal_data := jsonb_set(meal_data, '{portions}', to_jsonb(total - taken));
      meal_data := jsonb_set(meal_data, '{small}', to_jsonb(small - taken_small));
      UPDATE public.household_items i SET data = meal_data, client = NULL
        WHERE i.household_id = p_household_id AND i.id = meal_id;
      movement_id := 'plan-op:' || gen_random_uuid()::text;
      INSERT INTO public.household_items(household_id, id, kind, data, client)
        VALUES (p_household_id, movement_id, 'log', jsonb_build_object(
          'id', movement_id, 'ts', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'scope', 'freezer', 'type', 'out', 'name', coalesce(meal_data->>'name', ''),
          'qty', taken, 'count', 1, 'unit', 'Portionen', 'location', coalesce(meal_data->>'location', ''),
          'note', 'Geplant: ' || to_char(plan_date, 'DD.MM.YYYY'),
          'by', coalesce(split_part(auth.jwt()->>'email', '@', 1), '')
        ), NULL);
    END IF;
  END IF;

  -- A missing meal or insufficient stock is processed once, with a recorded shortfall.
  completion := jsonb_build_object('movementId', movement_id, 'deducted', taken, 'shortfall', wanted - taken);
  plan_data := jsonb_set(jsonb_set(plan_data, '{done}', 'true'::jsonb), '{completion}', completion);
  UPDATE public.household_items i SET data = plan_data, client = NULL
    WHERE i.household_id = p_household_id AND i.id = p_plan_id;
  RETURN jsonb_build_object('status', 'completed', 'meal_id', meal_id,
    'movement_id', movement_id, 'shortfall', wanted - taken);
END;
$function$;

REVOKE ALL PRIVILEGES ON FUNCTION public.complete_meal_plan(uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_meal_plan(uuid,text) TO authenticated;
COMMIT;
