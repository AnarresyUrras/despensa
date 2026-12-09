-- DB-03 (#8), phase 1: additive server-side quantity adjustment contract.
-- Apply to the dedicated test project first. Existing client writes are unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.inventory_operations (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  request jsonb NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, operation_id)
);
ALTER TABLE public.inventory_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.inventory_operations
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.adjust_inventory_quantity(
  p_household_id uuid,
  p_operation_id uuid,
  p_item_id text,
  p_quantity text,
  p_delta integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor uuid := auth.uid();
  payload jsonb;
  previous public.inventory_operations%ROWTYPE;
  item_data jsonb;
  item_kind text;
  total numeric;
  small numeric;
  quantity numeric;
  next_quantity numeric;
  log_data jsonb;
  log_id text;
  movement_scope text;
  movement_note text;
  response jsonb;
BEGIN
  -- Lock membership against concurrent deletion before performing privileged writes.
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor
    FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  IF p_operation_id IS NULL OR p_item_id IS NULL OR btrim(p_item_id) = ''
     OR p_quantity IS NULL OR p_quantity NOT IN ('closed', 'opened', 'M', 'S')
     OR p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Invalid inventory adjustment' USING ERRCODE = '22023';
  END IF;

  payload := jsonb_build_object('item_id', p_item_id, 'quantity', p_quantity, 'delta', p_delta);
  -- Claim the operation ID in the same transaction. Concurrent duplicates wait.
  INSERT INTO public.inventory_operations(household_id, operation_id, actor_id, request)
    VALUES (p_household_id, p_operation_id, actor, payload)
    ON CONFLICT (household_id, operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o
      WHERE o.household_id = p_household_id AND o.operation_id = p_operation_id;
    IF previous.actor_id <> actor OR previous.request IS DISTINCT FROM payload THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE = '22023';
    END IF;
    IF previous.result IS NULL THEN
      RAISE EXCEPTION 'Operation result missing' USING ERRCODE = 'XX000';
    END IF;
    -- This is the original receipt, not a fresh snapshot of the item.
    RETURN previous.result || jsonb_build_object('replayed', true);
  END IF;

  SELECT i.data, i.kind INTO item_data, item_kind FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_item_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory item not found' USING ERRCODE = 'P0002';
  END IF;

  IF item_kind = 'stock' AND p_quantity IN ('closed','opened') THEN
    IF jsonb_typeof(item_data->'closed') IS DISTINCT FROM 'number'
       OR jsonb_typeof(item_data->'opened') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid stored stock quantities' USING ERRCODE = '22023';
    END IF;
    IF (item_data->>'closed')::numeric < 0 OR (item_data->>'opened')::numeric < 0 THEN
      RAISE EXCEPTION 'Invalid stored stock quantities' USING ERRCODE = '22023';
    END IF;
    quantity := (item_data->>p_quantity)::numeric;
    next_quantity := quantity + p_delta::numeric;
    IF next_quantity < 0 OR next_quantity > 9007199254740991 THEN
      RAISE EXCEPTION 'Insufficient or invalid stock quantity' USING ERRCODE = '22023';
    END IF;
    item_data := jsonb_set(item_data, ARRAY[p_quantity], to_jsonb(next_quantity));
    movement_scope := 'stock';
    movement_note := CASE p_quantity WHEN 'opened' THEN 'geöffnete Packung' ELSE 'geschlossene Packung' END;
  ELSIF item_kind = 'meal' AND p_quantity IN ('M','S') THEN
    IF jsonb_typeof(item_data->'portions') IS DISTINCT FROM 'number'
       OR (item_data ? 'small' AND jsonb_typeof(item_data->'small') IS DISTINCT FROM 'number') THEN
      RAISE EXCEPTION 'Invalid stored portion quantities' USING ERRCODE = '22023';
    END IF;
    total := (item_data->>'portions')::numeric;
    small := coalesce((item_data->>'small')::numeric, 0);
    IF total < 0 OR small < 0 OR small > total OR trunc(total) <> total OR trunc(small) <> small THEN
      RAISE EXCEPTION 'Invalid stored portion quantities' USING ERRCODE = '22023';
    END IF;
    quantity := CASE p_quantity WHEN 'S' THEN small ELSE total - small END;
    next_quantity := quantity + p_delta::numeric;
    IF next_quantity < 0 OR total + p_delta::numeric > 9007199254740991 THEN
      RAISE EXCEPTION 'Insufficient or invalid portion quantity' USING ERRCODE = '22023';
    END IF;
    movement_note := concat_ws(' · ', CASE WHEN total + p_delta = 0 AND p_delta < 0 THEN 'Letzte Portion' END,
      CASE WHEN small > 0 OR p_quantity = 'S' THEN 'Größe ' || p_quantity END);
    item_data := jsonb_set(item_data, '{portions}', to_jsonb(total + p_delta::numeric));
    item_data := jsonb_set(item_data, '{small}', to_jsonb(small + CASE WHEN p_quantity = 'S' THEN p_delta::numeric ELSE 0 END));
    movement_scope := 'freezer';
  ELSE
    RAISE EXCEPTION 'Quantity type does not match inventory item' USING ERRCODE = '22023';
  END IF;

  UPDATE public.household_items i SET data = item_data, client = NULL
    WHERE i.household_id = p_household_id AND i.id = p_item_id;

  -- An individual movement per operation avoids concurrent daily-log overwrites.
  -- The existing UI already groups movements by date, product and direction.
  log_id := 'op:' || p_operation_id::text;
  log_data := jsonb_build_object(
    'id', log_id, 'ts', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scope', movement_scope, 'type', CASE WHEN p_delta > 0 THEN 'in' ELSE 'out' END,
    'name', coalesce(item_data->>'name', ''), 'qty', abs(p_delta::numeric), 'count', 1,
    'unit', CASE WHEN movement_scope = 'stock' THEN coalesce(item_data->>'unit', '') ELSE 'Portionen' END,
    'location', coalesce(item_data->>'location', ''), 'note', movement_note,
    'by', coalesce(split_part(auth.jwt()->>'email', '@', 1), '')
  );
  INSERT INTO public.household_items(household_id, id, kind, data, client)
    VALUES (p_household_id, log_id, 'log', log_data, NULL);
  response := jsonb_build_object('item', item_data, 'movement', log_data, 'kind', item_kind, 'replayed', false);
  UPDATE public.inventory_operations o SET result = response
    WHERE o.household_id = p_household_id AND o.operation_id = p_operation_id;
  RETURN response;
END;
$function$;

REVOKE ALL PRIVILEGES ON FUNCTION public.adjust_inventory_quantity(uuid,uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_quantity(uuid,uuid,text,text,integer) TO authenticated;
COMMIT;
