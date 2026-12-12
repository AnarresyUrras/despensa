-- FREEZER-01 (#71): shared layout record type.
-- Additive migration; no existing data is rewritten.
-- Apply only after the remaining freezer assignment/integrity changes are validated.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.household_items
  DROP CONSTRAINT household_items_kind_check,
  ADD CONSTRAINT household_items_kind_check CHECK (kind IN (
    'stock', 'meal', 'log', 'catalog', 'shopping', 'plan', 'purchase', 'cook', 'cat', 'freezer_layout'
  ));

CREATE OR REPLACE FUNCTION public.apply_household_mutation(
  p_household_id uuid,
  p_operation_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor uuid := auth.uid();
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  changes jsonb;
  change_data jsonb;
  expected_data jsonb;
  next_data jsonb;
  current_row public.household_items%ROWTYPE;
  item_exists boolean;
  item_id text;
  item_kind text;
  records jsonb := '[]'::jsonb;
  receipt jsonb;
BEGIN
  -- Verify membership before accessing privileged data.
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.household_members m
  WHERE m.household_id = p_household_id
    AND m.user_id = actor
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;

  IF p_operation_id IS NULL
     OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'Invalid household mutation'
      USING ERRCODE = '22023';
  END IF;

  IF p_payload - 'changes' <> '{}'::jsonb
     OR jsonb_typeof(p_payload->'changes')
        IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION 'Invalid mutation payload'
      USING ERRCODE = '22023';
  END IF;

  changes := p_payload->'changes';

  IF jsonb_array_length(changes) = 0
     OR jsonb_array_length(changes) > 500
  THEN
    RAISE EXCEPTION 'Invalid mutation batch size'
      USING ERRCODE = '22023';
  END IF;

  request_data := jsonb_build_object(
    'action', 'apply_household_mutation',
    'payload', p_payload
  );

  -- The ledger entry and business writes commit together.
  INSERT INTO public.inventory_operations(
    household_id,
    operation_id,
    actor_id,
    request
  )
  VALUES (
    p_household_id,
    p_operation_id,
    actor,
    request_data
  )
  ON CONFLICT (household_id, operation_id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT *
    INTO STRICT previous
    FROM public.inventory_operations o
    WHERE o.household_id = p_household_id
      AND o.operation_id = p_operation_id;

    IF previous.actor_id <> actor
       OR previous.request IS DISTINCT FROM request_data
    THEN
      RAISE EXCEPTION 'Operation ID already used with different input'
        USING ERRCODE = '22023';
    END IF;

    IF previous.result IS NULL THEN
      RAISE EXCEPTION 'Operation result missing'
        USING ERRCODE = 'XX000';
    END IF;

    RETURN previous.result ||
      jsonb_build_object('replayed', true);
  END IF;

  -- Validate every requested record before performing writes.
  FOR change_data IN
    SELECT value FROM jsonb_array_elements(changes)
  LOOP
    IF jsonb_typeof(change_data) IS DISTINCT FROM 'object'
       OR NOT (
         change_data ?& ARRAY[
           'id', 'kind', 'expected', 'next'
         ]
       )
       OR change_data - ARRAY[
         'id', 'kind', 'expected', 'next'
       ] <> '{}'::jsonb
    THEN
      RAISE EXCEPTION 'Invalid mutation change'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(change_data->'id')
         IS DISTINCT FROM 'string'
       OR btrim(coalesce(change_data->>'id', '')) = ''
       OR jsonb_typeof(change_data->'kind')
         IS DISTINCT FROM 'string'
    THEN
      RAISE EXCEPTION 'Invalid mutation identity'
        USING ERRCODE = '22023';
    END IF;

    item_kind := change_data->>'kind';

    IF item_kind NOT IN (
      'cat', 'catalog', 'shopping',
      'purchase', 'plan', 'cook', 'meal', 'freezer_layout'
    ) THEN
      RAISE EXCEPTION 'Unsupported generic mutation kind'
        USING ERRCODE = '22023';
    END IF;

    expected_data := change_data->'expected';
    next_data := change_data->'next';

    IF jsonb_typeof(expected_data) NOT IN ('object', 'null')
       OR jsonb_typeof(next_data) NOT IN ('object', 'null')
       OR (
         expected_data = 'null'::jsonb
         AND next_data = 'null'::jsonb
       )
    THEN
      RAISE EXCEPTION 'Invalid mutation state'
        USING ERRCODE = '22023';
    END IF;

    IF next_data <> 'null'::jsonb
       AND (
         jsonb_typeof(next_data->'id')
           IS DISTINCT FROM 'string'
         OR next_data->>'id'
           IS DISTINCT FROM change_data->>'id'
       )
    THEN
      RAISE EXCEPTION 'Record identity mismatch'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- One mutation may address each record only once.
  IF (
    SELECT count(DISTINCT value->>'id')
    FROM jsonb_array_elements(changes)
  ) <> jsonb_array_length(changes)
  THEN
    RAISE EXCEPTION 'Duplicate mutation record'
      USING ERRCODE = '22023';
  END IF;

  -- Share household serialization with inventory workflows.
  PERFORM 1
  FROM public.households h
  WHERE h.id = p_household_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household not found'
      USING ERRCODE = '42501';
  END IF;

  -- Lock records in deterministic order.
  FOR change_data IN
    SELECT value
    FROM jsonb_array_elements(changes)
    ORDER BY value->>'id'
  LOOP
    item_id := change_data->>'id';
    item_kind := change_data->>'kind';
    expected_data := change_data->'expected';
    next_data := change_data->'next';

    SELECT *
    INTO current_row
    FROM public.household_items i
    WHERE i.household_id = p_household_id
      AND i.id = item_id
    FOR UPDATE NOWAIT;

    item_exists := FOUND;

    -- JSON null explicitly represents a missing record.
    IF expected_data = 'null'::jsonb THEN
      IF item_exists THEN
        RAISE EXCEPTION 'Record already exists'
          USING ERRCODE = 'PT409';
      END IF;
    ELSE
      IF NOT item_exists
         OR current_row.kind IS DISTINCT FROM item_kind
      THEN
        RAISE EXCEPTION 'Record changed; review mutation'
          USING ERRCODE = 'PT409';

      ELSIF current_row.data IS DISTINCT FROM expected_data THEN
        IF item_kind = 'catalog'
           AND next_data <> 'null'::jsonb
           AND jsonb_array_length(changes) = 1
        THEN
          next_data :=
            public._merge_outbox_catalog_price_append(
              expected_data,
              next_data,
              current_row.data
            );

          IF next_data IS NULL THEN
            RAISE EXCEPTION 'Catalog conflict requires review'
              USING ERRCODE = 'PT409';
          END IF;
        ELSE
          RAISE EXCEPTION 'Record changed; review mutation'
            USING ERRCODE = 'PT409';
        END IF;
      END IF;
    END IF;

    -- Recipes without portions may be created here.
    -- All other inventory changes require DB-03 RPCs.
    IF item_kind = 'meal' THEN
      IF item_exists
         OR next_data = 'null'::jsonb
         OR next_data->'portions'
           IS DISTINCT FROM '0'::jsonb
         OR next_data->'small'
           IS DISTINCT FROM '0'::jsonb
      THEN
        RAISE EXCEPTION 'Inventory workflow required'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    -- Completed plans may be deleted by history cleanup,
    -- but must not be reset into pending plans.
    IF item_kind = 'plan'
       AND next_data <> 'null'::jsonb
    THEN
      IF next_data->'done'
           IS DISTINCT FROM 'false'::jsonb
         OR next_data ? 'completion'
         OR (
           item_exists
           AND current_row.data->'done' = 'true'::jsonb
         )
      THEN
        RAISE EXCEPTION 'Plan completion workflow required'
          USING ERRCODE = '22023';
      END IF;

      IF jsonb_typeof(next_data->'mealId')
           IS DISTINCT FROM 'string'
         OR jsonb_typeof(next_data->'date')
           IS DISTINCT FROM 'string'
         OR jsonb_typeof(next_data->'portions')
           IS DISTINCT FROM 'number'
      THEN
        RAISE EXCEPTION 'Invalid meal plan'
          USING ERRCODE = '22023';
      END IF;

      IF item_id IS DISTINCT FROM
           'plan:' || (next_data->>'date')
         OR (next_data->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         OR (next_data->>'portions')::numeric <= 0
         OR trunc((next_data->>'portions')::numeric)
           <> (next_data->>'portions')::numeric
         OR (next_data->>'portions')::numeric > 9007199254740991
      THEN
        RAISE EXCEPTION 'Invalid meal plan'
          USING ERRCODE = '22023';
      END IF;

      IF (next_data->>'date')::date <
         (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date
      THEN
        RAISE EXCEPTION 'Planned date has already passed'
          USING ERRCODE = 'PT409';
      END IF;

      PERFORM 1
      FROM public.household_items i
      WHERE i.household_id = p_household_id
        AND i.kind = 'meal'
        AND i.id = next_data->>'mealId';

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Planned recipe no longer exists'
          USING ERRCODE = 'PT409';
      END IF;
    END IF;

    -- Preserve the BUG-01 distinction between calculated
    -- requirements, user decisions and confirmed purchases.
    IF item_kind = 'shopping'
       AND next_data <> 'null'::jsonb
    THEN
      IF item_id LIKE 'auto:%'
         OR item_id LIKE 'rez:%'
         OR item_id LIKE 'bought:%'
      THEN
        RAISE EXCEPTION 'Derived requirement or purchase is not writable'
          USING ERRCODE = '22023';
      END IF;

      IF item_id LIKE 'check:%' THEN
        IF next_data->'auto'
             IS DISTINCT FROM 'true'::jsonb
           OR next_data->'done'
             IS DISTINCT FROM 'false'::jsonb
           OR item_id IS DISTINCT FROM
                'check:' || (next_data->>'checkedFor')
           OR jsonb_typeof(next_data->'decisionToken')
                IS DISTINCT FROM 'string'
           OR btrim(coalesce(next_data->>'decisionToken', '')) = ''
           OR next_data ? 'invalidated'
        THEN
          RAISE EXCEPTION 'Invalid shopping check'
            USING ERRCODE = '22023';
        END IF;

      ELSIF item_id LIKE 'dismiss:%' THEN
        IF next_data->'auto'
             IS DISTINCT FROM 'true'::jsonb
           OR next_data->'done'
             IS DISTINCT FROM 'false'::jsonb
           OR item_id IS DISTINCT FROM
                'dismiss:' || (next_data->>'dismissalFor')
           OR jsonb_typeof(next_data->'dismissedUntil')
                IS DISTINCT FROM 'number'
        THEN
          RAISE EXCEPTION 'Invalid shopping dismissal'
            USING ERRCODE = '22023';
        END IF;

      ELSE
        IF next_data->'auto' = 'true'::jsonb
           OR next_data ? 'checkedFor'
           OR next_data ? 'dismissalFor'
           OR next_data ? 'purchasedAt'
        THEN
          RAISE EXCEPTION 'Invalid manual shopping record'
            USING ERRCODE = '22023';
        END IF;

        -- Existing linked shopping items may be edited,
        -- but purchase completion must remain atomic.
        IF next_data ? 'stockId'
           OR (
             item_exists
             AND current_row.data ? 'stockId'
           )
        THEN
          IF NOT item_exists
             OR next_data->'stockId'
               IS DISTINCT FROM current_row.data->'stockId'
             OR next_data->'done'
               IS DISTINCT FROM current_row.data->'done'
          THEN
            RAISE EXCEPTION 'Shopping purchase workflow required'
              USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    END IF;

    -- Free expenses can be inserted or deleted.
    -- Do not rewrite existing purchase history.
    IF item_kind = 'purchase'
       AND item_exists
       AND next_data <> 'null'::jsonb
    THEN
      RAISE EXCEPTION 'Purchase history cannot be rewritten'
        USING ERRCODE = '22023';
    END IF;

    IF next_data = 'null'::jsonb THEN
      DELETE FROM public.household_items i
      WHERE i.household_id = p_household_id
        AND i.id = item_id;

    ELSIF item_exists THEN
      UPDATE public.household_items i
      SET data = next_data,
          client = NULL
      WHERE i.household_id = p_household_id
        AND i.id = item_id;

    ELSE
      -- A concurrent insertion must fail, not overwrite.
      INSERT INTO public.household_items(
        household_id,
        id,
        kind,
        data,
        client
      )
      VALUES (
        p_household_id,
        item_id,
        item_kind,
        next_data,
        NULL
      );
    END IF;

    records := records || jsonb_build_array(
      jsonb_build_object(
        'id', item_id,
        'kind', item_kind
      )
    );
  END LOOP;

  receipt := jsonb_build_object(
    'action', 'apply_household_mutation',
    'records', records,
    'replayed', false
  );

  UPDATE public.inventory_operations o
  SET result = receipt
  WHERE o.household_id = p_household_id
    AND o.operation_id = p_operation_id;

  RETURN receipt;
END;
$function$;

REVOKE ALL ON FUNCTION
  public.apply_household_mutation(uuid, uuid, jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.apply_household_mutation(uuid, uuid, jsonb)
TO authenticated;

COMMIT;
