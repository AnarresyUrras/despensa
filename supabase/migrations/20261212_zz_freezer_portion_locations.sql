-- FREEZER-01 (#71): server-side distribution and atomic portion transfers.
-- Additive migration. Apply only after freezer_layout_integrity in the test project.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._freezer_location_key(entry jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  loc text := coalesce(entry->>'location', '');
  box_id text := coalesce(entry->>'box', '');
BEGIN
  IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
     OR (entry ? 'location' AND jsonb_typeof(entry->'location') NOT IN ('string','null'))
     OR (entry ? 'box' AND jsonb_typeof(entry->'box') NOT IN ('string','null')) THEN
    RAISE EXCEPTION 'Invalid storage location' USING ERRCODE = '22023';
  END IF;
  RETURN CASE WHEN box_id LIKE 'freezer-box:%' THEN jsonb_build_array('compartment', box_id)
              ELSE jsonb_build_array('legacy', loc, box_id) END;
END;
$$;

CREATE FUNCTION public._freezer_read_locations(meal jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  total numeric := public._inventory_number(meal->'portions', 9007199254740991, true);
  small_count numeric := public._inventory_number(coalesce(meal->'small','0'::jsonb), 9007199254740991, true);
  locations jsonb := '[]'::jsonb;
  entry jsonb;
  entry_key jsonb;
  seen jsonb := '[]'::jsonb;
  m numeric;
  s numeric;
  sum_total numeric := 0;
  sum_small numeric := 0;
BEGIN
  IF small_count > total THEN RAISE EXCEPTION 'Invalid small portions' USING ERRCODE = '22023'; END IF;
  PERFORM public._freezer_location_key(meal);
  IF NOT meal ? 'portionLocations' THEN
    IF total = 0 THEN RETURN locations; END IF;
    RETURN jsonb_build_array(jsonb_build_object('location',coalesce(meal->>'location',''),
      'box',coalesce(meal->>'box',''),'medium',total-small_count,'small',small_count));
  END IF;
  IF jsonb_typeof(meal->'portionLocations') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid portion locations' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(meal->'portionLocations') < 2 THEN
    RAISE EXCEPTION 'Noncanonical portion locations' USING ERRCODE = '22023';
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(meal->'portionLocations') LOOP
    entry_key := public._freezer_location_key(entry);
    IF jsonb_typeof(entry->'location') IS DISTINCT FROM 'string'
       OR jsonb_typeof(entry->'box') IS DISTINCT FROM 'string'
       OR entry - ARRAY['location','box','medium','small'] <> '{}'::jsonb
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(seen) k WHERE k=entry_key) THEN
      RAISE EXCEPTION 'Invalid or duplicate portion location' USING ERRCODE = '22023';
    END IF;
    m := public._inventory_number(entry->'medium',9007199254740991,true);
    s := public._inventory_number(entry->'small',9007199254740991,true);
    IF m+s=0 THEN RAISE EXCEPTION 'Empty portion location' USING ERRCODE = '22023'; END IF;
    seen := seen || jsonb_build_array(entry_key);
    sum_total := sum_total + m + s;
    sum_small := sum_small + s;
    locations := locations || jsonb_build_array(entry);
  END LOOP;
  IF sum_total <> total OR sum_small <> small_count
     OR public._freezer_location_key(locations->0) IS DISTINCT FROM public._freezer_location_key(meal) THEN
    RAISE EXCEPTION 'Portion distribution does not match inventory' USING ERRCODE = '22023';
  END IF;
  RETURN locations;
END;
$$;

CREATE FUNCTION public._freezer_pack_locations(meal jsonb, locations jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  active jsonb := '[]'::jsonb;
  entry jsonb;
  m numeric;
  s numeric;
  total numeric := 0;
  small_count numeric := 0;
  primary_location jsonb;
  result jsonb;
BEGIN
  FOR entry IN SELECT value FROM jsonb_array_elements(locations) LOOP
    m := public._inventory_number(entry->'medium',9007199254740991,true);
    s := public._inventory_number(entry->'small',9007199254740991,true);
    IF m+s>0 THEN
      active := active || jsonb_build_array(entry);
      total := total+m+s;
      small_count := small_count+s;
    END IF;
  END LOOP;
  primary_location := coalesce(active->0,meal);
  result := (meal - 'portionLocations') || jsonb_build_object('portions',total,'small',small_count,
    'location',coalesce(primary_location->>'location',''),'box',coalesce(primary_location->>'box',''));
  IF jsonb_array_length(active)>1 THEN result := result || jsonb_build_object('portionLocations',active); END IF;
  PERFORM public._freezer_read_locations(result);
  RETURN result;
END;
$$;

CREATE FUNCTION public._freezer_add_locations(meal jsonb, m numeric, s numeric)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE locations jsonb := public._freezer_read_locations(meal);
BEGIN
  IF jsonb_array_length(locations)=0 THEN
    locations := jsonb_build_array(jsonb_build_object('location',coalesce(meal->>'location',''),
      'box',coalesce(meal->>'box',''),'medium',m,'small',s));
  ELSE
    locations := jsonb_set(locations,'{0,medium}',to_jsonb((locations#>>'{0,medium}')::numeric+m));
    locations := jsonb_set(locations,'{0,small}',to_jsonb((locations#>>'{0,small}')::numeric+s));
  END IF;
  RETURN public._freezer_pack_locations(meal,locations);
END;
$$;

-- Match the local rules: preferred freezer first, M before S within each
-- priority group. Explicit size requests never consume the other size.
CREATE FUNCTION public._freezer_consume_locations(hid uuid, meal jsonb, amount numeric, size text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  locations jsonb := public._freezer_read_locations(meal);
  deducted jsonb := '[]'::jsonb;
  preferred_boxes text[];
  priority boolean;
  field text;
  idx integer;
  entry jsonb;
  taken numeric;
  remaining numeric := amount;
BEGIN
  PERFORM public._inventory_number(to_jsonb(amount),9007199254740991,true);
  IF size IS NOT NULL AND size NOT IN ('M','S') THEN RAISE EXCEPTION 'Invalid portion size' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(array_agg(b->>'id'),ARRAY[]::text[]) INTO preferred_boxes
  FROM public.household_items i CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
  WHERE i.household_id=hid AND i.kind='freezer_layout' AND i.data->'preferred'='true'::jsonb;
  FOREACH priority IN ARRAY ARRAY[true,false] LOOP
    FOREACH field IN ARRAY (CASE size WHEN 'M' THEN ARRAY['medium'] WHEN 'S' THEN ARRAY['small'] ELSE ARRAY['medium','small'] END) LOOP
      FOR idx IN 0..jsonb_array_length(locations)-1 LOOP
        entry := locations->idx;
        IF ((entry->>'box')=ANY(preferred_boxes)) IS DISTINCT FROM priority THEN CONTINUE; END IF;
        taken := least(remaining,(entry->>field)::numeric);
        IF taken<=0 THEN CONTINUE; END IF;
        locations := jsonb_set(locations,ARRAY[idx::text,field],to_jsonb((entry->>field)::numeric-taken));
        remaining := remaining-taken;
        deducted := deducted || jsonb_build_array(jsonb_build_object('location',entry->>'location','box',entry->>'box',
          'medium',CASE WHEN field='medium' THEN taken ELSE 0 END,'small',CASE WHEN field='small' THEN taken ELSE 0 END));
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('meal',public._freezer_pack_locations(meal,locations),'deducted',deducted,'shortfall',remaining);
END;
$$;

CREATE FUNCTION public._freezer_resize_locations(hid uuid, meal jsonb, m numeric, s numeric)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  before_s numeric := coalesce((meal->>'small')::numeric,0);
  before_m numeric := (meal->>'portions')::numeric-before_s;
  next_meal jsonb;
BEGIN
  next_meal := public._freezer_consume_locations(hid,meal,greatest(0,before_m-m),'M')->'meal';
  next_meal := public._freezer_consume_locations(hid,next_meal,greatest(0,before_s-s),'S')->'meal';
  RETURN public._freezer_add_locations(next_meal,greatest(0,m-before_m),greatest(0,s-before_s));
END;
$$;

CREATE FUNCTION public._freezer_transfer_locations(meal jsonb, source jsonb, destination jsonb, m numeric, s numeric)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  locations jsonb := public._freezer_read_locations(meal);
  source_key jsonb := public._freezer_location_key(source);
  destination_key jsonb := public._freezer_location_key(destination);
  source_idx integer;
  destination_idx integer;
  idx integer;
  entry jsonb;
  result jsonb;
BEGIN
  PERFORM public._inventory_number(to_jsonb(m),9007199254740991,true);
  PERFORM public._inventory_number(to_jsonb(s),9007199254740991,true);
  IF m+s=0 OR source_key=destination_key THEN RAISE EXCEPTION 'Invalid portion transfer' USING ERRCODE = '22023'; END IF;
  FOR idx IN 0..jsonb_array_length(locations)-1 LOOP
    entry := locations->idx;
    IF public._freezer_location_key(entry)=source_key THEN source_idx:=idx; END IF;
    IF public._freezer_location_key(entry)=destination_key THEN destination_idx:=idx; END IF;
  END LOOP;
  IF source_idx IS NULL THEN RAISE EXCEPTION 'Source location no longer exists' USING ERRCODE = 'PT409'; END IF;
  entry := locations->source_idx;
  IF m>(entry->>'medium')::numeric OR s>(entry->>'small')::numeric THEN
    RAISE EXCEPTION 'Insufficient portions at the source' USING ERRCODE = 'PT409';
  END IF;
  locations := jsonb_set(locations,ARRAY[source_idx::text,'medium'],to_jsonb((entry->>'medium')::numeric-m));
  locations := jsonb_set(locations,ARRAY[source_idx::text,'small'],to_jsonb((entry->>'small')::numeric-s));
  IF destination_idx IS NULL THEN
    locations := locations || jsonb_build_array(jsonb_build_object('location',destination->>'location','box',destination->>'box','medium',m,'small',s));
  ELSE
    entry := locations->destination_idx;
    locations := jsonb_set(locations,ARRAY[destination_idx::text],jsonb_build_object('location',destination->>'location',
      'box',destination->>'box','medium',(entry->>'medium')::numeric+m,'small',(entry->>'small')::numeric+s));
  END IF;
  result := public._freezer_pack_locations(meal,locations);
  IF result->'portions' IS DISTINCT FROM meal->'portions' OR result->'small' IS DISTINCT FROM coalesce(meal->'small','0'::jsonb) THEN
    RAISE EXCEPTION 'Portion transfer must conserve inventory' USING ERRCODE = '22023';
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public._freezer_location_key(jsonb),public._freezer_read_locations(jsonb),
  public._freezer_pack_locations(jsonb,jsonb),public._freezer_add_locations(jsonb,numeric,numeric),
  public._freezer_consume_locations(uuid,jsonb,numeric,text),public._freezer_resize_locations(uuid,jsonb,numeric,numeric),
  public._freezer_transfer_locations(jsonb,jsonb,jsonb,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public._guard_freezer_layout_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  hid uuid;
  previous_layout jsonb;
  next_layout jsonb;
  box_id text;
  box_ids text[] := ARRAY[]::text[];
  old_box_id text;
  old_portions numeric := 0;
  new_portions numeric;
  levels_count numeric;
  rows_count numeric;
  columns_count numeric;
  compartment jsonb;
BEGIN
  -- This AFTER trigger runs only after the row's normal permissions/RLS checks.
  -- Avoid interfering with unrelated inventory, logs or legacy free-text locations.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.kind = 'freezer_layout' OR NEW.kind = 'freezer_layout'
       OR (OLD.kind = 'meal' AND coalesce(OLD.data->>'box', '') LIKE 'freezer-box:%')
       OR (NEW.kind = 'meal' AND coalesce(NEW.data->>'box', '') LIKE 'freezer-box:%')
       OR (OLD.kind = 'meal' AND OLD.data ? 'portionLocations')
       OR (NEW.kind = 'meal' AND NEW.data ? 'portionLocations') THEN
      IF OLD.household_id IS DISTINCT FROM NEW.household_id
         OR OLD.id IS DISTINCT FROM NEW.id OR OLD.kind IS DISTINCT FROM NEW.kind THEN
        RAISE EXCEPTION 'Cannot change a structured freezer record identity' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind = 'freezer_layout' THEN previous_layout := OLD.data; END IF;
    IF OLD.kind = 'meal' THEN
      old_box_id := OLD.data->>'box';
      IF jsonb_typeof(OLD.data->'portions') = 'number' THEN
        old_portions := (OLD.data->>'portions')::numeric;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    hid := OLD.household_id;
    IF OLD.kind <> 'freezer_layout' THEN RETURN NULL; END IF;
  ELSE
    hid := NEW.household_id;
    IF NEW.kind = 'freezer_layout' THEN
      next_layout := NEW.data;
    ELSIF NEW.kind = 'meal' THEN
      box_id := NEW.data->>'box';
      IF NEW.data ? 'portionLocations' THEN
        -- Validate the complete distribution, including secondary compartments.
        SELECT coalesce(array_agg(entry->>'box'),ARRAY[]::text[]) INTO box_ids
        FROM jsonb_array_elements(public._freezer_read_locations(NEW.data)) entry
        WHERE entry->>'box' LIKE 'freezer-box:%';
      ELSE
        IF coalesce(box_id, '') NOT LIKE 'freezer-box:%' THEN RETURN NULL; END IF;
        IF jsonb_typeof(NEW.data->'portions') IS DISTINCT FROM 'number' THEN
          RAISE EXCEPTION 'Invalid stored portion quantities' USING ERRCODE = '22023';
        END IF;
        new_portions := (NEW.data->>'portions')::numeric;
        IF box_id IS NOT DISTINCT FROM old_box_id
           AND NOT (old_portions <= 0 AND new_portions > 0) THEN RETURN NULL; END IF;
        box_ids := ARRAY[box_id];
      END IF;
    ELSE
      RETURN NULL;
    END IF;
  END IF;

  -- Supabase API uses READ COMMITTED; a stale repeatable-read snapshot cannot
  -- safely validate cross-record references using the existing household lock.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Freezer configuration requires READ COMMITTED' USING ERRCODE = '0A000';
  END IF;

  -- Reuse the household serialization lock. NOWAIT prevents deadlocks with
  -- legacy direct writes and quantity RPCs that already hold an item lock.
  -- A conflicting transaction fails atomically and can be retried.
  PERFORM 1 FROM public.households h WHERE h.id = hid FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN NULL; END IF; -- household cascade cleanup
    RAISE EXCEPTION 'Household not found' USING ERRCODE = '42501';
  END IF;

  IF next_layout IS NOT NULL THEN
    IF jsonb_typeof(next_layout) IS DISTINCT FROM 'object'
       OR next_layout->>'id' IS DISTINCT FROM NEW.id
       OR NEW.id NOT LIKE 'freezer-layout:%'
       OR jsonb_typeof(next_layout->'name') IS DISTINCT FROM 'string'
       OR btrim(next_layout->>'name') = ''
       OR jsonb_typeof(next_layout->'levels') IS DISTINCT FROM 'number'
       OR jsonb_typeof(next_layout->'rows') IS DISTINCT FROM 'number'
       OR jsonb_typeof(next_layout->'columns') IS DISTINCT FROM 'number'
       OR jsonb_typeof(next_layout->'compartments') IS DISTINCT FROM 'array'
       OR (next_layout ? 'preferred' AND jsonb_typeof(next_layout->'preferred') IS DISTINCT FROM 'boolean') THEN
      RAISE EXCEPTION 'Invalid freezer layout' USING ERRCODE = '22023';
    END IF;
    levels_count := (next_layout->>'levels')::numeric;
    rows_count := (next_layout->>'rows')::numeric;
    columns_count := (next_layout->>'columns')::numeric;
    IF levels_count NOT BETWEEN 1 AND 10 OR trunc(levels_count) <> levels_count
       OR rows_count NOT BETWEEN 1 AND 10 OR trunc(rows_count) <> rows_count
       OR columns_count NOT BETWEEN 1 AND 10 OR trunc(columns_count) <> columns_count
       OR levels_count * rows_count * columns_count > 100
       OR jsonb_array_length(next_layout->'compartments') <> levels_count * rows_count * columns_count THEN
      RAISE EXCEPTION 'Invalid freezer dimensions' USING ERRCODE = '22023';
    END IF;
    FOR compartment IN SELECT value FROM jsonb_array_elements(next_layout->'compartments') LOOP
      IF jsonb_typeof(compartment) IS DISTINCT FROM 'object'
         OR jsonb_typeof(compartment->'id') IS DISTINCT FROM 'string'
         OR compartment->>'id' NOT LIKE 'freezer-box:%'
         OR length(compartment->>'id') <= length('freezer-box:')
         OR jsonb_typeof(compartment->'name') IS DISTINCT FROM 'string'
         OR btrim(compartment->>'name') = ''
         OR jsonb_typeof(compartment->'level') IS DISTINCT FROM 'number'
         OR jsonb_typeof(compartment->'row') IS DISTINCT FROM 'number'
         OR jsonb_typeof(compartment->'column') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid freezer compartment' USING ERRCODE = '22023';
      END IF;
      IF (compartment->>'level')::numeric < 0 OR (compartment->>'level')::numeric >= levels_count
         OR trunc((compartment->>'level')::numeric) <> (compartment->>'level')::numeric
         OR (compartment->>'row')::numeric < 0 OR (compartment->>'row')::numeric >= rows_count
         OR trunc((compartment->>'row')::numeric) <> (compartment->>'row')::numeric
         OR (compartment->>'column')::numeric < 0 OR (compartment->>'column')::numeric >= columns_count
         OR trunc((compartment->>'column')::numeric) <> (compartment->>'column')::numeric THEN
        RAISE EXCEPTION 'Invalid freezer compartment position' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(next_layout->'compartments') b
      GROUP BY b->>'id' HAVING count(*) > 1
    ) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(next_layout->'compartments') b
      GROUP BY b->'level', b->'row', b->'column' HAVING count(*) > 1
    ) OR EXISTS (
      SELECT 1 FROM public.household_items i
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind = 'freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) AS e(box)
      JOIN LATERAL jsonb_array_elements(next_layout->'compartments') AS n(box)
        ON e.box->>'id' = n.box->>'id'
      WHERE i.household_id = hid AND i.kind = 'freezer_layout' AND i.id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'Duplicate freezer compartment' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF previous_layout IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(previous_layout->'compartments') old_box
    JOIN public.household_items m ON m.household_id = hid AND m.kind = 'meal'
      AND (m.data->>'box' = old_box->>'id'
        OR m.data->'portionLocations' @> jsonb_build_array(jsonb_build_object('box',old_box->>'id')))
    WHERE (CASE WHEN jsonb_typeof(m.data->'portions') = 'number'
                THEN (m.data->>'portions')::numeric > 0 ELSE true END)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(next_layout->'compartments', '[]'::jsonb)) retained
        WHERE retained->>'id' = old_box->>'id'
      )
  ) THEN
    RAISE EXCEPTION 'An occupied freezer compartment cannot be removed' USING ERRCODE = 'PT409';
  END IF;

  FOREACH box_id IN ARRAY box_ids LOOP
  IF NOT EXISTS (
    SELECT 1 FROM public.household_items i
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind = 'freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) AS b(box)
    WHERE i.household_id = hid AND i.kind = 'freezer_layout' AND b.box->>'id' = box_id
  ) THEN
    RAISE EXCEPTION 'Freezer compartment no longer exists; assign a new box or clear the assignment'
      USING ERRCODE = 'PT409';
  END IF;
  END LOOP;
  RETURN NULL;
END;
$function$;


-- Direct API writes to a distributed meal are not safe: old clients may omit
-- secondary locations. Existing security-definer workflows remain authorized.
CREATE FUNCTION public._guard_distributed_meal_direct_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user IN ('anon','authenticated','service_role') THEN
    IF TG_OP='UPDATE' THEN
      IF ((OLD.kind='meal' AND OLD.data ? 'portionLocations') OR
          (NEW.kind='meal' AND NEW.data ? 'portionLocations')) AND OLD IS DISTINCT FROM NEW THEN
        RAISE EXCEPTION 'Distributed meal requires an inventory workflow' USING ERRCODE='PT409';
      END IF;
    ELSIF NEW.kind='meal' AND NEW.data ? 'portionLocations' THEN
      RAISE EXCEPTION 'Distributed meal requires an inventory workflow' USING ERRCODE='PT409';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_distributed_meal_direct_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER distributed_meal_direct_write BEFORE INSERT OR UPDATE ON public.household_items
FOR EACH ROW EXECUTE FUNCTION public._guard_distributed_meal_direct_write();

-- A preference switch can update two layouts in either order. Check the final
-- transaction state while the existing household lock still serializes writes.
CREATE FUNCTION public._guard_freezer_preference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (SELECT count(*) FROM public.household_items i WHERE i.household_id=NEW.household_id
      AND i.kind='freezer_layout' AND i.data->'preferred'='true'::jsonb)>1 THEN
    RAISE EXCEPTION 'Only one preferred freezer per household' USING ERRCODE='PT409';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_freezer_preference() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER freezer_preference_unique AFTER INSERT OR UPDATE ON public.household_items
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind='freezer_layout')
EXECUTE FUNCTION public._guard_freezer_preference();

-- Do not silently choose a winner if earlier clients created duplicates.
DO $$ BEGIN
  IF EXISTS (SELECT household_id FROM public.household_items WHERE kind='freezer_layout'
    AND data->'preferred'='true'::jsonb GROUP BY household_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Resolve duplicate preferred freezers before migration' USING ERRCODE='PT409';
  END IF;
END; $$;


CREATE OR REPLACE FUNCTION public.adjust_inventory_quantity(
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
  deduction jsonb;
  movement_location text;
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

  -- Serialize with transfers and preference changes before locking the meal.
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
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
    IF item_data ? 'portionLocations' THEN
      IF p_delta<0 THEN
        deduction := public._freezer_consume_locations(p_household_id,item_data,-p_delta::numeric,p_quantity);
        item_data := deduction->'meal';
        SELECT string_agg(DISTINCT entry->>'location', ' · ' ORDER BY entry->>'location') INTO movement_location
        FROM jsonb_array_elements(deduction->'deducted') entry;
      ELSE
        item_data := public._freezer_add_locations(item_data,CASE WHEN p_quantity='M' THEN p_delta ELSE 0 END,
          CASE WHEN p_quantity='S' THEN p_delta ELSE 0 END);
      END IF;
    ELSE
      item_data := jsonb_set(item_data, '{portions}', to_jsonb(total + p_delta::numeric));
      item_data := jsonb_set(item_data, '{small}', to_jsonb(small + CASE WHEN p_quantity = 'S' THEN p_delta::numeric ELSE 0 END));
    END IF;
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
    'location', coalesce(movement_location,item_data->>'location', ''), 'note', movement_note,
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

CREATE OR REPLACE FUNCTION public.complete_meal_plan(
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
  deduction jsonb;
  movement_location text;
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

  -- Serialize with storage transfers before locking the plan and meal.
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
  -- A concurrent call waits and sees done=true.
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
      IF meal_data ? 'portionLocations' THEN
        deduction := public._freezer_consume_locations(p_household_id,meal_data,taken);
        meal_data := deduction->'meal';
        SELECT string_agg(DISTINCT entry->>'location', ' · ' ORDER BY entry->>'location') INTO movement_location
        FROM jsonb_array_elements(deduction->'deducted') entry;
      ELSE
        meal_data := jsonb_set(meal_data, '{portions}', to_jsonb(total - taken));
        meal_data := jsonb_set(meal_data, '{small}', to_jsonb(small - taken_small));
      END IF;
      UPDATE public.household_items i SET data = meal_data, client = NULL
        WHERE i.household_id = p_household_id AND i.id = meal_id;
      movement_id := 'plan-op:' || gen_random_uuid()::text;
      INSERT INTO public.household_items(household_id, id, kind, data, client)
        VALUES (p_household_id, movement_id, 'log', jsonb_build_object(
          'id', movement_id, 'ts', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'scope', 'freezer', 'type', 'out', 'name', coalesce(meal_data->>'name', ''),
          'qty', taken, 'count', 1, 'unit', 'Portionen', 'location', coalesce(movement_location,meal_data->>'location', ''),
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

CREATE OR REPLACE FUNCTION public._apply_inventory_workflow(
  hid uuid, op_id uuid, action_name text, payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  result_data jsonb;
  records jsonb := '[]'::jsonb;
  used jsonb := '[]'::jsonb;
  missing jsonb := '[]'::jsonb;
  item jsonb;
  original_item jsonb;
  destination jsonb;
  destination_box text;
  destination_name text;
  meal jsonb;
  ingredient jsonb;
  stock jsonb;
  product jsonb;
  observation jsonb;
  purchase jsonb;
  target_id text;
  stock_id text;
  meal_id text;
  purchase_id text;
  shop_name text;
  item_kind text;
  change_key text;
  current_value jsonb;
  expected_value jsonb;
  old_amount numeric;
  new_amount numeric;
  permitted_keys text[];
  desired_done boolean;
  closed_count numeric;
  opened_count numeric;
  total numeric;
  small numeric;
  medium_added numeric;
  small_added numeric;
  amount numeric;
  required numeric;
  taken_open numeric;
  taken_closed numeric;
  taken numeric;
  price numeric;
  observed_size numeric;
  pack_size numeric;
  usual numeric;
  log_index integer := 0;
  day_text text := ((clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date)::text;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF op_id IS NULL OR action_name IS NULL OR action_name NOT IN ('complete_cooking','register_purchase','set_shopping_done','recook_meal','create_cooked_meal','edit_inventory_item','delete_inventory_item','create_stock','add_catalog_stock','transfer_meal_portions')
     OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid inventory workflow' USING ERRCODE='22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',payload);
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES (hid,op_id,actor,request_data)
    ON CONFLICT ON CONSTRAINT inventory_operations_pkey DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o
      WHERE o.household_id=hid AND o.operation_id=op_id;
    IF previous.actor_id <> actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF previous.result IS NULL THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='XX000'; END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;

  -- Serialize these workflows within a household, including creation of missing stock rows.
  -- NO KEY UPDATE is compatible with foreign-key key-share locks taken by the ledger.
  PERFORM 1 FROM public.households h WHERE h.id=hid FOR NO KEY UPDATE;
  -- Lock stock in a stable order before matching ingredients or creating stock.
  -- Quantity adjustment RPCs lock the same individual item rows.
  IF action_name<>'transfer_meal_portions' THEN
    PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' ORDER BY i.id FOR UPDATE;
  END IF;

  IF action_name='transfer_meal_portions' THEN
    target_id := payload->>'id';
    IF btrim(coalesce(target_id,''))='' OR jsonb_typeof(payload->'expectedLocations') IS DISTINCT FROM 'array'
       OR jsonb_typeof(payload->'source') IS DISTINCT FROM 'object'
       OR jsonb_typeof(payload->'destination') IS DISTINCT FROM 'object'
       OR payload - ARRAY['id','expectedLocations','source','destination','medium','small'] <> '{}'::jsonb THEN
      RAISE EXCEPTION 'Invalid portion transfer payload' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO meal FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='meal' FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Meal not found' USING ERRCODE='P0002'; END IF;
    IF public._freezer_read_locations(meal) IS DISTINCT FROM payload->'expectedLocations' THEN
      RAISE EXCEPTION 'Portion locations changed; reopen the transfer form' USING ERRCODE='PT409';
    END IF;
    destination := payload->'destination';
    IF jsonb_typeof(destination->'box') IS DISTINCT FROM 'string'
       OR jsonb_typeof(destination->'location') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid destination' USING ERRCODE='22023';
    END IF;
    destination_box := destination->>'box';
    IF destination_box<>'' THEN
      SELECT i.data->>'name' INTO destination_name FROM public.household_items i
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
        WHERE i.household_id=hid AND i.kind='freezer_layout' AND b->>'id'=destination_box;
      IF NOT FOUND THEN RAISE EXCEPTION 'Destination compartment no longer exists' USING ERRCODE='PT409'; END IF;
      destination := jsonb_build_object('location',destination_name,'box',destination_box);
    END IF;
    medium_added := public._inventory_number(payload->'medium',max_safe,true);
    small_added := public._inventory_number(payload->'small',max_safe,true);
    meal := public._freezer_transfer_locations(meal,payload->'source',destination,medium_added,small_added);
    UPDATE public.household_items i SET data=meal,client=NULL WHERE i.household_id=hid AND i.id=target_id;
    records := jsonb_build_array(jsonb_build_object('id',target_id,'kind','meal'));

  ELSIF action_name IN ('complete_cooking','recook_meal','create_cooked_meal') THEN
    IF action_name='complete_cooking' THEN
      target_id := payload#>>'{cook,id}';
      SELECT i.data INTO item FROM public.household_items i
        WHERE i.household_id=hid AND i.id=target_id AND i.kind='cook' FOR UPDATE;
      IF NOT FOUND OR item IS DISTINCT FROM payload->'cook' THEN
        RAISE EXCEPTION 'Cooking entry was already completed or changed' USING ERRCODE='22023';
      END IF;
      meal_id := item->>'mealId';
    ELSIF action_name='recook_meal' THEN
      meal_id := payload->>'mealId';
    ELSE
      meal := payload->'meal';
      meal_id := meal->>'id';
      IF jsonb_typeof(meal) IS DISTINCT FROM 'object' OR btrim(coalesce(meal_id,''))=''
         OR btrim(coalesce(meal->>'name',''))='' OR jsonb_typeof(meal->'date') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'Invalid new cooked meal' USING ERRCODE='22023';
      END IF;
      -- Derive the new quantities from the supplied batch, then start at zero.
      medium_added := public._inventory_number(meal->'portions',max_safe,true)
        - public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
      small_added := public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
      IF medium_added<0 THEN RAISE EXCEPTION 'Invalid new cooked portions' USING ERRCODE='22023'; END IF;
      meal := jsonb_set(jsonb_set(meal,'{portions}','0'::jsonb),'{small}','0'::jsonb);
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,meal_id,'meal',meal,NULL)
        ON CONFLICT (household_id,id) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'Meal ID already exists' USING ERRCODE='22023'; END IF;
    END IF;
    IF action_name<>'create_cooked_meal' THEN
      medium_added := public._inventory_number(payload->'medium',max_safe,true);
      small_added := public._inventory_number(payload->'small',max_safe,true);
      SELECT i.data INTO meal FROM public.household_items i
        WHERE i.household_id=hid AND i.id=meal_id AND i.kind='meal' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found' USING ERRCODE='P0002'; END IF;
    END IF;
    IF medium_added+small_added>max_safe OR (action_name='recook_meal' AND medium_added+small_added=0) THEN
      RAISE EXCEPTION 'Invalid cooking request' USING ERRCODE='22023';
    END IF;
    total := public._inventory_number(meal->'portions',max_safe,true);
    small := public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
    IF action_name='recook_meal' AND total<>0 THEN
      RAISE EXCEPTION 'Recipe is no longer empty; review current portions' USING ERRCODE='22023';
    END IF;
    IF small>total OR total+medium_added+small_added>max_safe THEN
      RAISE EXCEPTION 'Invalid stored portions' USING ERRCODE='22023';
    END IF;
    IF medium_added+small_added>0 THEN
      IF total=0 AND action_name<>'create_cooked_meal' THEN meal := jsonb_set(meal,'{date}',to_jsonb(day_text)); END IF;
      IF meal ? 'portionLocations' THEN
        meal := public._freezer_add_locations(meal,medium_added,small_added);
      ELSE
        meal := jsonb_set(jsonb_set(meal,'{portions}',to_jsonb(total+medium_added+small_added)),
          '{small}',to_jsonb(small+small_added));
      END IF;
      UPDATE public.household_items i SET data=meal,client=NULL WHERE i.household_id=hid AND i.id=meal_id;
      log_index := log_index+1;
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':'||log_index,meal,'freezer',medium_added+small_added,'in',CASE action_name WHEN 'recook_meal' THEN 'Neu zubereitet' WHEN 'create_cooked_meal' THEN 'Neues Gericht' ELSE 'Gekocht (Wochenrezept)' END));
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal'));

    IF meal ? 'ingredients' AND jsonb_typeof(meal->'ingredients') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid stored ingredients' USING ERRCODE='22023';
    END IF;
    FOR ingredient IN SELECT value FROM jsonb_array_elements(coalesce(meal->'ingredients','[]'::jsonb)) LOOP
      required := public._inventory_number(ingredient->'qty',max_safe,true);
      IF required=0 THEN RAISE EXCEPTION 'Invalid ingredient quantity' USING ERRCODE='22023'; END IF;
      -- Preserve the existing ID-first and name-fallback matching behavior.
      SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='stock' AND
          (i.id=ingredient->>'stockId' OR (btrim(coalesce(ingredient->>'name',''))<>'' AND
            lower(btrim(i.data->>'name'))=lower(btrim(ingredient->>'name'))))
        ORDER BY CASE WHEN i.id=ingredient->>'stockId' THEN 0 ELSE 1 END,i.seq LIMIT 1 FOR UPDATE;
      IF NOT FOUND THEN CONTINUE; END IF; -- Untracked ingredients remain untracked.
      closed_count := public._inventory_number(stock->'closed',max_safe,false);
      opened_count := public._inventory_number(stock->'opened',max_safe,false);
      taken_open := least(opened_count,required);
      taken_closed := least(closed_count,required-taken_open);
      taken := taken_open+taken_closed;
      IF taken>0 THEN
        stock := jsonb_set(jsonb_set(stock,'{opened}',to_jsonb(opened_count-taken_open)),
          '{closed}',to_jsonb(closed_count-taken_closed));
        UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
        records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
        log_index := log_index+1;
        records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
          'workflow:'||op_id::text||':'||log_index,stock,'stock',taken,'out','Gekocht: '||coalesce(meal->>'name','')));
        used := used || jsonb_build_array(coalesce(stock->>'name','')||' ×'||taken::text);
      END IF;
      IF taken<required THEN missing := missing || jsonb_build_array(jsonb_build_object('name',coalesce(stock->>'name',''),'qty',required-taken)); END IF;
    END LOOP;
    IF action_name='complete_cooking' THEN
      DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=target_id AND i.kind='cook';
      records := records || jsonb_build_array(jsonb_build_object('id',target_id,'kind','cook'));
    END IF;

  ELSIF action_name='register_purchase' THEN
    target_id := payload->>'productId';
    shop_name := payload->>'shop';
    amount := public._inventory_number(payload->'qty',max_safe,true);
    IF amount=0 OR btrim(coalesce(shop_name,''))='' OR btrim(coalesce(target_id,''))='' THEN
      RAISE EXCEPTION 'Invalid purchase request' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO product FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='catalog' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Catalog product not found' USING ERRCODE='P0002'; END IF;
    -- Verify the chosen observation still matches the latest recorded price for the store.
    SELECT h.value INTO observation FROM jsonb_array_elements(coalesce(product->'priceHistory','[]'::jsonb)) WITH ORDINALITY h(value,pos)
      WHERE lower(h.value->>'shop')=lower(shop_name) ORDER BY h.pos DESC LIMIT 1;
    IF NOT FOUND OR observation IS DISTINCT FROM payload->'observation' THEN
      RAISE EXCEPTION 'Price has changed; review the purchase' USING ERRCODE='22023';
    END IF;
    price := public._inventory_number(observation->'price',max_safe,false);
    pack_size := public._inventory_number(coalesce(product->'packSize','1'::jsonb),max_safe,false);
    observed_size := public._inventory_number(coalesce(observation->'size','0'::jsonb),max_safe,false);
    usual := public._inventory_number(coalesce(product->'usualPrice','0'::jsonb),max_safe,false);
    IF price<=0 OR pack_size<=0 THEN RAISE EXCEPTION 'Invalid purchase price' USING ERRCODE='22023'; END IF;
    IF observed_size>0 THEN price := price/observed_size*pack_size; END IF;
    IF price>max_safe OR price*amount>max_safe THEN RAISE EXCEPTION 'Invalid purchase total' USING ERRCODE='22023'; END IF;
    IF btrim(coalesce(product->>'name',''))='' OR btrim(coalesce(product->>'defaultLocation',''))='' THEN
      RAISE EXCEPTION 'Invalid catalog product' USING ERRCODE='22023';
    END IF;
    SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='stock' AND i.data->>'name'=product->>'name'
        AND i.data->>'location'=product->>'defaultLocation' ORDER BY i.seq LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      closed_count := public._inventory_number(stock->'closed',max_safe,false);
      PERFORM public._inventory_number(stock->'opened',max_safe,false);
      IF closed_count+amount>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
      stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count+amount));
      UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
    ELSE
      stock_id := gen_random_uuid()::text;
      stock := jsonb_build_object('id',stock_id,'name',product->>'name','location',product->>'defaultLocation',
        'closed',amount,'opened',0,'unit','Packungen','expiry','','notes','','min',0,'ean',coalesce(product->>'ean',''));
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL);
    END IF;
    purchase_id := 'purchase:'||op_id::text;
    purchase := jsonb_build_object('id',purchase_id,'date',day_text,'shop',shop_name,'name',product->>'name',
      'productId',target_id,'qty',amount,'price',round(price,2),'usual',usual,'saving',greatest(0,(usual-price)*amount));
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,purchase_id,'purchase',purchase,NULL);
    records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),jsonb_build_object('id',purchase_id,'kind','purchase'),
      public._inventory_workflow_movement(hid,'workflow:'||op_id::text||':1',stock,'stock',amount,'in','Eingekauft bei '||shop_name));

  ELSIF action_name IN ('create_stock','add_catalog_stock') THEN
    IF action_name='create_stock' THEN
      stock := payload->'stock';
      stock_id := stock->>'id';
      IF jsonb_typeof(stock) IS DISTINCT FROM 'object' OR btrim(coalesce(stock_id,''))=''
         OR btrim(coalesce(stock->>'name',''))='' OR btrim(coalesce(stock->>'location',''))='' THEN
        RAISE EXCEPTION 'Invalid new stock' USING ERRCODE='22023';
      END IF;
      amount := public._inventory_number(stock->'closed',max_safe,false)+public._inventory_number(stock->'opened',max_safe,false);
      PERFORM public._inventory_number(coalesce(stock->'min','0'::jsonb),max_safe,false);
      IF amount>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL)
        ON CONFLICT (household_id,id) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'Stock ID already exists' USING ERRCODE='22023'; END IF;
    ELSE
      target_id := payload->>'productId';
      SELECT i.data INTO product FROM public.household_items i
        WHERE i.household_id=hid AND i.id=target_id AND i.kind='catalog' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Catalog product not found' USING ERRCODE='P0002'; END IF;
      IF btrim(coalesce(product->>'name',''))='' OR btrim(coalesce(product->>'defaultLocation',''))='' THEN
        RAISE EXCEPTION 'Invalid catalog product' USING ERRCODE='22023';
      END IF;
      amount := 1;
      SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='stock' AND i.data->>'name'=product->>'name'
          AND i.data->>'location'=product->>'defaultLocation' ORDER BY i.seq LIMIT 1 FOR UPDATE;
      IF FOUND THEN
        closed_count := public._inventory_number(stock->'closed',max_safe,false);
        PERFORM public._inventory_number(stock->'opened',max_safe,false);
        IF closed_count+amount>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
        stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count+amount));
        UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
      ELSE
        stock_id := gen_random_uuid()::text;
        stock := jsonb_build_object('id',stock_id,'name',product->>'name','location',product->>'defaultLocation',
          'closed',amount,'opened',0,'unit','Packungen','expiry','','notes','','min',0,'ean',coalesce(product->>'ean',''));
        INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL);
      END IF;
    END IF;
    records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
    IF amount>0 THEN
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':1',stock,'stock',amount,'in',
        CASE WHEN action_name='create_stock' THEN 'Neues Produkt' ELSE 'Aus Angebote' END));
    END IF;

  ELSIF action_name IN ('edit_inventory_item','delete_inventory_item') THEN
    target_id := payload->>'id';
    item_kind := payload->>'kind';
    IF item_kind IS NULL OR item_kind NOT IN ('stock','meal') OR btrim(coalesce(target_id,''))=''
       OR jsonb_typeof(payload->'expected') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid inventory edit' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO item FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind=item_kind FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item not found' USING ERRCODE='P0002'; END IF;
    IF item_kind='stock' THEN
      permitted_keys := ARRAY['name','location','closed','opened','unit','expiry','min','notes'];
      closed_count := public._inventory_number(item->'closed',max_safe,false);
      opened_count := public._inventory_number(item->'opened',max_safe,false);
      IF closed_count IS DISTINCT FROM public._inventory_number(payload#>'{expected,closed}',max_safe,false)
         OR opened_count IS DISTINCT FROM public._inventory_number(payload#>'{expected,opened}',max_safe,false) THEN
        RAISE EXCEPTION 'Stock changed; reopen the edit form' USING ERRCODE='22023';
      END IF;
      old_amount := closed_count+opened_count;
    ELSE
      permitted_keys := ARRAY['name','date','portions','small','location','box','category','recipeUrl','recipeText','photoPath','pdfPath','ingredients'];
      total := public._inventory_number(item->'portions',max_safe,true);
      small := public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true);
      IF small>total OR total IS DISTINCT FROM public._inventory_number(payload#>'{expected,portions}',max_safe,true)
         OR small IS DISTINCT FROM public._inventory_number(payload#>'{expected,small}',max_safe,true) THEN
        RAISE EXCEPTION 'Portions changed; reopen the edit form' USING ERRCODE='22023';
      END IF;
      old_amount := total;
    END IF;
    IF action_name='edit_inventory_item' THEN
      IF jsonb_typeof(payload->'changes') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid inventory edit fields' USING ERRCODE='22023';
      END IF;
      FOR change_key IN SELECT jsonb_object_keys(payload->'changes') LOOP
        IF NOT change_key=ANY(permitted_keys) OR NOT (payload->'expected' ? change_key) THEN
          RAISE EXCEPTION 'Invalid inventory edit field' USING ERRCODE='22023';
        END IF;
        current_value := item->change_key;
        expected_value := payload->'expected'->change_key;
        -- Old rows can omit optional fields that the client normalizes to defaults.
        IF current_value IS NULL AND (expected_value IN ('""'::jsonb,'0'::jsonb,'[]'::jsonb,'null'::jsonb)) THEN
          current_value := expected_value;
        END IF;
        IF current_value IS DISTINCT FROM expected_value THEN
          RAISE EXCEPTION 'Inventory item changed; reopen the edit form' USING ERRCODE='22023';
        END IF;
        IF change_key=ANY(ARRAY['closed','opened','min','portions','small']) THEN
          PERFORM public._inventory_number(payload->'changes'->change_key,max_safe,change_key IN ('portions','small'));
        ELSIF change_key='ingredients' THEN
          IF jsonb_typeof(payload->'changes'->change_key) IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Invalid ingredients' USING ERRCODE='22023';
          END IF;
          FOR ingredient IN SELECT value FROM jsonb_array_elements(payload->'changes'->change_key) LOOP
            IF public._inventory_number(ingredient->'qty',max_safe,true)=0 THEN
              RAISE EXCEPTION 'Invalid ingredient quantity' USING ERRCODE='22023';
            END IF;
          END LOOP;
        ELSIF jsonb_typeof(payload->'changes'->change_key) IS DISTINCT FROM 'string' THEN
          RAISE EXCEPTION 'Invalid inventory edit value' USING ERRCODE='22023';
        END IF;
      END LOOP;
      original_item := item;
      item := item || (payload->'changes');
      IF item_kind='stock' THEN
        new_amount := public._inventory_number(item->'closed',max_safe,false)+public._inventory_number(item->'opened',max_safe,false);
      ELSE
        new_amount := public._inventory_number(item->'portions',max_safe,true);
        IF public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true)>new_amount THEN
          RAISE EXCEPTION 'Invalid small portions' USING ERRCODE='22023';
        END IF;
      END IF;
      IF btrim(coalesce(item->>'name',''))='' OR new_amount>max_safe THEN
        RAISE EXCEPTION 'Invalid edited inventory' USING ERRCODE='22023';
      END IF;
      IF item_kind='meal' AND original_item ? 'portionLocations' THEN
        IF public._freezer_location_key(original_item) IS DISTINCT FROM public._freezer_location_key(item) THEN
          RAISE EXCEPTION 'Use the portion transfer workflow to change storage' USING ERRCODE='PT409';
        END IF;
        item := public._freezer_resize_locations(hid,original_item,new_amount-public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true),
          public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true))
          || ((payload->'changes') - ARRAY['portions','small','location','box']::text[]);
      END IF;
      UPDATE public.household_items i SET data=item,client=NULL WHERE i.household_id=hid AND i.id=target_id;
    ELSE
      new_amount := 0;
      DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=target_id AND i.kind=item_kind;
    END IF;
    records := jsonb_build_array(jsonb_build_object('id',target_id,'kind',item_kind));
    IF new_amount<>old_amount THEN
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':1',item,CASE WHEN item_kind='stock' THEN 'stock' ELSE 'freezer' END,
        abs(new_amount-old_amount),CASE WHEN new_amount>old_amount THEN 'in' ELSE 'out' END,
        CASE WHEN action_name='edit_inventory_item' THEN 'Korrektur' WHEN item_kind='stock' THEN 'Produkt gelöscht' ELSE 'Gericht gelöscht' END));
    END IF;

  ELSE -- set_shopping_done
    target_id := payload#>>'{shopping,id}';
    IF target_id IS NULL OR jsonb_typeof(payload->'done') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Invalid shopping completion' USING ERRCODE='22023';
    END IF;
    desired_done := (payload->>'done')::boolean;
    SELECT i.data INTO item FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='shopping' FOR UPDATE;
    IF NOT FOUND OR item IS DISTINCT FROM payload->'shopping' OR jsonb_typeof(item->'done') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Shopping entry changed; review the list' USING ERRCODE='22023';
    END IF;
    IF desired_done IS DISTINCT FROM (item->>'done')::boolean THEN
      amount := public._inventory_number(item->'qty',max_safe,false);
      IF amount=0 THEN RAISE EXCEPTION 'Invalid shopping quantity' USING ERRCODE='22023'; END IF;
      stock_id := item->>'stockId';
      IF stock_id IS NOT NULL AND stock_id<>'' THEN
        SELECT i.data INTO stock FROM public.household_items i
          WHERE i.household_id=hid AND i.id=stock_id AND i.kind='stock' FOR UPDATE;
        IF FOUND THEN
          closed_count := public._inventory_number(stock->'closed',max_safe,false);
          PERFORM public._inventory_number(stock->'opened',max_safe,false);
          taken := CASE WHEN desired_done THEN amount ELSE least(closed_count,amount) END;
          total := closed_count + CASE WHEN desired_done THEN taken ELSE -taken END;
          IF total>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
          IF taken>0 THEN
            stock := jsonb_set(stock,'{closed}',to_jsonb(total));
            UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
            records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),
              public._inventory_workflow_movement(hid,'workflow:'||op_id::text||':1',stock,'stock',taken,
                CASE WHEN desired_done THEN 'in' ELSE 'out' END,CASE WHEN desired_done THEN 'Eingekauft (Einkaufsliste)' ELSE 'Einkauf rückgängig' END));
          END IF;
        END IF;
      END IF;
      UPDATE public.household_items i SET data=jsonb_set(item,'{done}',to_jsonb(desired_done)),client=NULL
        WHERE i.household_id=hid AND i.id=target_id;
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',target_id,'kind','shopping'));
  END IF;
  -- Multiple recipe ingredients may refer to the same stock record.
  SELECT coalesce(jsonb_agg(DISTINCT r.value),'[]'::jsonb) INTO records FROM jsonb_array_elements(records) r(value);
  result_data := jsonb_build_object('action',action_name,'records',records,'used',used,'missing',missing,'replayed',false);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op_id;
  RETURN result_data;
END;
$$;


CREATE FUNCTION public.transfer_meal_portions(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'transfer_meal_portions',$3);
$$;
REVOKE ALL ON FUNCTION public.transfer_meal_portions(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.transfer_meal_portions(uuid,uuid,jsonb) TO authenticated;
COMMIT;
