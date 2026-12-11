-- DB-02 (#7): dedicated test project only.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();

  baseline jsonb := '{
    "id":"catalog-a",
    "name":"Fictional beans",
    "packSize":400,
    "unit":"g",
    "usualPrice":1.20,
    "targetPrice":0.95,
    "bestPrice":1.20,
    "priceHistory":[]
  }';

  aldi jsonb := '{
    "date":"2026-12-10",
    "shop":"Aldi",
    "price":0.79,
    "size":400
  }';

  rewe jsonb := '{
    "date":"2026-12-11",
    "shop":"REWE",
    "price":0.99,
    "size":400
  }';

  local_edit jsonb;
  remote_edit jsonb;
  merged jsonb;
  payload jsonb;
  receipt jsonb;
  actual jsonb;
  capped jsonb;
BEGIN
  local_edit := baseline || jsonb_build_object(
    'priceHistory', jsonb_build_array(aldi),
    'bestPrice', 0.79
  );

  remote_edit := baseline || jsonb_build_object(
    'priceHistory', jsonb_build_array(rewe),
    'bestPrice', 0.99
  );

  -- 1. Independent prices retain both observations.
  merged := public._merge_outbox_catalog_price_append(
    baseline, local_edit, remote_edit
  );

  IF merged IS NULL
     OR merged->'priceHistory' IS DISTINCT FROM
        jsonb_build_array(rewe, aldi)
     OR merged->'bestPrice' IS DISTINCT FROM '0.79'::jsonb
     OR merged->'targetPrice' IS DISTINCT FROM baseline->'targetPrice'
  THEN
    RAISE EXCEPTION 'Compatible price merge failed';
  END IF;

  RAISE NOTICE 'PASS 01: Compatible supermarket observations';

  -- 2. Same supermarket, including case differences.
  IF public._merge_outbox_catalog_price_append(
    baseline,
    local_edit,
    jsonb_set(remote_edit, '{priceHistory,0,shop}', '"aldi"')
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Same-shop conflict accepted';
  END IF;

  RAISE NOTICE 'PASS 02: Same-shop conflict';

  -- 3. Product edits must not be silently overwritten.
  IF public._merge_outbox_catalog_price_append(
    baseline,
    local_edit,
    jsonb_set(remote_edit, '{packSize}', '500')
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Package size conflict accepted';
  END IF;

  IF public._merge_outbox_catalog_price_append(
    baseline,
    local_edit,
    jsonb_set(remote_edit, '{name}', '"Other product"')
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Product identity conflict accepted';
  END IF;

  RAISE NOTICE 'PASS 03: Product metadata protection';

  -- 4. Explicit best-price edits are not observations.
  IF public._merge_outbox_catalog_price_append(
    baseline,
    local_edit,
    jsonb_set(remote_edit, '{bestPrice}', '0.50')
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Explicit best-price edit accepted';
  END IF;

  RAISE NOTICE 'PASS 04: Explicit best-price conflict';

  -- 5. Existing history must remain unchanged.
  IF public._merge_outbox_catalog_price_append(
    remote_edit,
    merged,
    baseline
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'History deletion accepted as append';
  END IF;

  RAISE NOTICE 'PASS 05: History deletion protection';

  -- 6. Preserve the existing 150-observation limit.
  SELECT baseline || jsonb_build_object(
    'priceHistory', jsonb_agg(rewe),
    'bestPrice', 0.99
  )
  INTO capped
  FROM generate_series(1,149);

  IF public._merge_outbox_catalog_price_append(
    capped,
    capped || jsonb_build_object(
      'priceHistory',
        (capped->'priceHistory') || jsonb_build_array(aldi),
      'bestPrice', 0.79
    ),
    capped || jsonb_build_object(
      'priceHistory',
        (capped->'priceHistory') || jsonb_build_array(rewe)
    )
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'History limit exceeded';
  END IF;

  RAISE NOTICE 'PASS 06: History capacity protection';

  -- 7. Invalid observation values must not be merged.
  IF public._merge_outbox_catalog_price_append(
    baseline,
    jsonb_set(local_edit, '{priceHistory,0,price}', '-1'),
    remote_edit
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Negative price accepted';
  END IF;

  RAISE NOTICE 'PASS 07: Invalid observation protection';

  -- 8. The helper is private.
  IF has_function_privilege(
    'authenticated',
    'public._merge_outbox_catalog_price_append(jsonb,jsonb,jsonb)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public._merge_outbox_catalog_price_append(jsonb,jsonb,jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Unexpected helper permissions';
  END IF;

  RAISE NOTICE 'PASS 08: Private merge helper';

  SELECT id INTO STRICT actor
  FROM auth.users
  ORDER BY id
  LIMIT 1;

  PERFORM set_config(
    'request.jwt.claim.sub',
    actor::text,
    true
  );

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', actor)::text,
    true
  );

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'DB02 fictional price merge tests',
    upper(substr(replace(gen_random_uuid()::text, '-', ''),1,10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  INSERT INTO public.household_items(
    household_id, id, kind, data
  )
  VALUES (
    hid, 'catalog-a', 'catalog', remote_edit
  );

  payload := jsonb_build_object(
    'changes',
    jsonb_build_array(
      jsonb_build_object(
        'id', 'catalog-a',
        'kind', 'catalog',
        'expected', baseline,
        'next', local_edit
      )
    )
  );

  -- 9. Execute the merge through the real mutation RPC.
  receipt := public.apply_household_mutation(
    hid, op, payload
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'catalog-a';

  IF actual IS DISTINCT FROM merged
     OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
  THEN
    RAISE EXCEPTION 'RPC merge failed';
  END IF;

  IF (
    SELECT count(*)
    FROM public.household_items
    WHERE household_id = hid AND kind = 'catalog'
  ) <> 1 THEN
    RAISE EXCEPTION 'Product was duplicated';
  END IF;

  RAISE NOTICE 'PASS 09: Transactional catalog merge';

  -- 10. A lost response must not duplicate observations.
  receipt := public.apply_household_mutation(
    hid, op, payload
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'catalog-a';

  IF actual IS DISTINCT FROM merged
     OR receipt->'replayed' IS DISTINCT FROM 'true'::jsonb
     OR jsonb_array_length(actual->'priceHistory') <> 2
  THEN
    RAISE EXCEPTION 'Idempotent price replay failed';
  END IF;

  RAISE NOTICE 'PASS 10: No duplicate observation on replay';

  -- 11. The original request remains immutable.
  IF NOT EXISTS (
    SELECT 1
    FROM public.inventory_operations
    WHERE household_id = hid
      AND operation_id = op
      AND request->'payload' = payload
  ) THEN
    RAISE EXCEPTION 'Original ledger request was replaced';
  END IF;

  RAISE NOTICE 'PASS 11: Immutable original request';

  -- 12. A new conflicting operation must fail normally.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid, gen_random_uuid(), payload
    );

    RAISE EXCEPTION 'Same-shop conflict accepted by RPC';

  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 12: Explicit conflict classification';

END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

SELECT 'PASS: All 12 DB-02 price conflict test groups'
  AS result;

ROLLBACK;
