-- FREEZER-01 (#71): protect structured freezer assignments in every write path.
-- Requires 20261212_freezer_layout_kind.sql. No existing records are rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._guard_freezer_layout_integrity()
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
       OR (NEW.kind = 'meal' AND coalesce(NEW.data->>'box', '') LIKE 'freezer-box:%') THEN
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
      IF coalesce(box_id, '') NOT LIKE 'freezer-box:%' THEN RETURN NULL; END IF;
      IF jsonb_typeof(NEW.data->'portions') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid stored portion quantities' USING ERRCODE = '22023';
      END IF;
      new_portions := (NEW.data->>'portions')::numeric;
      -- Check explicit new assignments and replenishment of an empty recipe.
      -- An unchanged occupied meal remains protected by the layout deletion check.
      IF box_id IS NOT DISTINCT FROM old_box_id
         AND NOT (old_portions <= 0 AND new_portions > 0) THEN RETURN NULL; END IF;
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
       OR jsonb_typeof(next_layout->'compartments') IS DISTINCT FROM 'array' THEN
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
      AND m.data->>'box' = old_box->>'id'
    WHERE (CASE WHEN jsonb_typeof(m.data->'portions') = 'number'
                THEN (m.data->>'portions')::numeric > 0 ELSE true END)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(next_layout->'compartments', '[]'::jsonb)) retained
        WHERE retained->>'id' = old_box->>'id'
      )
  ) THEN
    RAISE EXCEPTION 'An occupied freezer compartment cannot be removed' USING ERRCODE = 'PT409';
  END IF;

  IF box_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.household_items i
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind = 'freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) AS b(box)
    WHERE i.household_id = hid AND i.kind = 'freezer_layout' AND b.box->>'id' = box_id
  ) THEN
    RAISE EXCEPTION 'Freezer compartment no longer exists; assign a new box or clear the assignment'
      USING ERRCODE = 'PT409';
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public._guard_freezer_layout_integrity()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER freezer_layout_integrity
AFTER INSERT OR UPDATE OR DELETE ON public.household_items
FOR EACH ROW EXECUTE FUNCTION public._guard_freezer_layout_integrity();

COMMIT;
