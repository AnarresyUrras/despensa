-- Optional stock-to-compartment reference. Quantities remain on the stock row.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure);
  fields text := 'permitted_keys := ARRAY[''name'',''location'',''closed'',''opened'',''unit'',''expiry'',''min'',''notes'',''packSize'',''packUnit'',''openedRemaining'',''remainingEstimated''];';
  create_receipt text := 'records := jsonb_build_array(jsonb_build_object(''id'',stock_id,''kind'',''stock''));';
  edit_receipt text := 'records := jsonb_build_array(jsonb_build_object(''id'',target_id,''kind'',item_kind));';
  location_receipt text := $append$
    records := records || coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'kind', 'cat'))
      FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='cat' AND i.data->>'name'='Gefrierschrank'
    ), '[]'::jsonb);
$append$;
BEGIN
  IF length(definition) - length(replace(definition,fields,'')) <> length(fields)
     OR length(definition) - length(replace(definition,create_receipt,'')) <> length(create_receipt)
     OR length(definition) - length(replace(definition,edit_receipt,'')) <> length(edit_receipt) THEN
    RAISE EXCEPTION 'Unexpected inventory workflow version; freezer stock not enabled';
  END IF;
  definition := replace(definition,fields,replace(fields,'''remainingEstimated''','''remainingEstimated'',''freezerBoxId'''));
  definition := replace(definition,create_receipt,create_receipt || E'\n' ||
    '    IF action_name=''create_stock'' AND coalesce(stock->>''freezerBoxId'','''')<>'''' THEN ' ||
    location_receipt || '    END IF;');
  definition := replace(definition,edit_receipt,edit_receipt || E'\n' ||
    '    IF item_kind=''stock'' AND action_name=''edit_inventory_item'' AND coalesce(payload->''changes''->>''freezerBoxId'','''')<>'''' THEN ' ||
    location_receipt || '    END IF;');
  EXECUTE definition;
END
$migration$;

-- Reusing the existing authenticated RPC keeps the v1 contract, retry receipt,
-- stock validation, household permissions and consumption handling in one place.
-- A distinct name prevents older servers from accepting new unguarded placement.
CREATE FUNCTION public.create_freezer_stock(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT public.create_stock($1,$2,$3) $$;
REVOKE ALL ON FUNCTION public.create_freezer_stock(uuid,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_freezer_stock(uuid,uuid,jsonb) TO authenticated;

CREATE FUNCTION public._guard_stock_freezer_compartments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  hid uuid;
  box_id text;
  previous_boxes jsonb;
  next_boxes jsonb := '[]'::jsonb;
  location_count integer;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.kind = 'freezer_layout' THEN
    hid := OLD.household_id;
    previous_boxes := OLD.data->'compartments';
    IF TG_OP <> 'DELETE' AND NEW.kind = 'freezer_layout' THEN
      next_boxes := NEW.data->'compartments';
    END IF;
    IF previous_boxes IS NOT DISTINCT FROM next_boxes THEN RETURN NULL; END IF;
  ELSIF TG_OP <> 'DELETE' AND NEW.kind = 'stock' AND NEW.data ? 'freezerBoxId' THEN
    box_id := NEW.data->>'freezerBoxId';
    IF jsonb_typeof(NEW.data->'freezerBoxId') IS DISTINCT FROM 'string'
       OR (box_id <> '' AND box_id !~ '^freezer-box:.+$') THEN
      RAISE EXCEPTION 'Invalid frozen stock compartment' USING ERRCODE = '22023';
    END IF;
    IF box_id = '' THEN RETURN NULL; END IF;
    IF NEW.data ? 'location' AND NEW.data->>'location' IS DISTINCT FROM 'Gefrierschrank' THEN
      RAISE EXCEPTION 'Frozen stock must use the freezer storage location' USING ERRCODE = '22023';
    END IF;
    hid := NEW.household_id;
    IF TG_OP = 'UPDATE' THEN
      IF OLD.household_id IS DISTINCT FROM NEW.household_id OR OLD.kind IS DISTINCT FROM NEW.kind OR OLD.id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'Frozen stock identity cannot change' USING ERRCODE = '22023';
      END IF;
      IF OLD.data->>'freezerBoxId' IS NOT DISTINCT FROM box_id THEN RETURN NULL; END IF;
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  -- Same ordering and lock as the existing meal/freezer integrity checks.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Freezer configuration requires READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  PERFORM 1 FROM public.households WHERE id = hid FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'Household not found' USING ERRCODE = '42501';
  END IF;

  IF previous_boxes IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(previous_boxes) old_box
    JOIN public.household_items s ON s.household_id = hid AND s.kind = 'stock'
      AND s.data->>'freezerBoxId' = old_box->>'id'
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(next_boxes) b WHERE b->>'id' = old_box->>'id')
  ) THEN
    RAISE EXCEPTION 'A freezer compartment assigned to a stock product cannot be removed' USING ERRCODE = 'PT409';
  END IF;
  IF box_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.household_items i
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind = 'freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
    WHERE i.household_id = hid AND i.kind = 'freezer_layout' AND b->>'id' = box_id
  ) THEN
    RAISE EXCEPTION 'Freezer compartment no longer exists; choose an existing box' USING ERRCODE = 'PT409';
  END IF;
  -- Create the normal v1 parent location on first assignment so existing
  -- purchase and replenishment operations can address the same stock record.
  IF box_id IS NOT NULL AND NEW.data->>'location' = 'Gefrierschrank' THEN
    SELECT count(*) INTO location_count FROM public.household_items
      WHERE household_id=hid AND kind='cat' AND data->>'name'='Gefrierschrank';
    IF location_count = 0 THEN
      INSERT INTO public.household_items(household_id,id,kind,data,client)
        VALUES(hid,'cat:freezer-stock','cat','{"id":"cat:freezer-stock","name":"Gefrierschrank"}'::jsonb,NULL);
    ELSIF location_count <> 1 THEN
      RAISE EXCEPTION 'The freezer storage location is ambiguous' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION public._guard_stock_freezer_compartments() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER household_items_stock_freezer_compartments
AFTER INSERT OR UPDATE OR DELETE ON public.household_items
FOR EACH ROW EXECUTE FUNCTION public._guard_stock_freezer_compartments();

COMMIT;
