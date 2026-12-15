BEGIN;

SET LOCAL lock_timeout = '5s';

DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  purchase_op uuid := gen_random_uuid();
  actual jsonb;
  result jsonb;
  observation jsonb := '{
    "date":"2026-12-01",
    "price":2.5,
    "size":1000,
    "shop":"Rewe"
  }';
  product jsonb;
  request_data jsonb;
BEGIN
  SELECT id INTO STRICT actor
  FROM auth.users LIMIT 1;

  PERFORM set_config(
    'request.jwt.claim.sub',
    actor::text,
    true
  );

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'RECIPE-03 disposable catalog tests',
    upper(substr(replace(
      gen_random_uuid()::text, '-', ''
    ), 1, 10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  product := jsonb_build_object(
    'id','catalog-rice',
    'name','Fictional rice',
    'ean','1234567890123',
    'packSize',1000,
    'unit','g',
    'usualPrice',3,
    'defaultLocation','Schrank 1',
    'priceHistory',jsonb_build_array(observation)
  );

  INSERT INTO public.household_items(
    household_id,id,kind,data
  )
  VALUES
    (hid,'catalog-rice','catalog',product),
    (hid,'stock-rice','stock','{
      "id":"stock-rice",
      "name":"Fictional rice",
      "location":"Schrank 1",
      "closed":2,
      "opened":1,
      "unit":"Packungen",
      "min":2,
      "notes":"Preserve existing notes",
      "expiry":"2027-06-01"
    }');

  -- Enrich existing stock through Angebote.

  PERFORM public.add_catalog_stock(
    hid,
    gen_random_uuid(),
    '{"productId":"catalog-rice"}'::jsonb
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id=hid AND id='stock-rice';

  IF NOT actual @> '{
    "closed":3,
    "opened":1,
    "packSize":1000,
    "packUnit":"g",
    "productId":"catalog-rice",
    "ean":"1234567890123",
    "openedRemaining":null,
    "remainingEstimated":false,
    "min":2,
    "notes":"Preserve existing notes",
    "expiry":"2027-06-01"
  }'::jsonb THEN
    RAISE EXCEPTION
      'Existing stock was not enriched: %', actual;
  END IF;

  -- Preserve confirmed remaining quantity.

  UPDATE public.household_items
  SET data=data || '{
    "openedRemaining":330,
    "remainingEstimated":true
  }'::jsonb
  WHERE household_id=hid AND id='stock-rice';

  request_data := jsonb_build_object(
    'productId','catalog-rice',
    'shop','Rewe',
    'qty',2,
    'observation',observation
  );

  PERFORM public.register_purchase(
    hid,purchase_op,request_data
  );

  result := public.register_purchase(
    hid,purchase_op,request_data
  );

  IF result->'replayed'
     IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Purchase replay failed';
  END IF;

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id=hid AND id='stock-rice';

  IF NOT actual @> '{
    "closed":5,
    "opened":1,
    "packSize":1000,
    "openedRemaining":330,
    "remainingEstimated":true
  }'::jsonb THEN
    RAISE EXCEPTION
      'Purchase changed existing metadata: %', actual;
  END IF;

  IF (
    SELECT count(*) FROM public.household_items
    WHERE household_id=hid AND kind='purchase'
  ) <> 1 THEN
    RAISE EXCEPTION 'Purchase was duplicated';
  END IF;

  -- A different package size must remain separate.

  UPDATE public.household_items
  SET data=data || '{"packSize":500}'::jsonb
  WHERE household_id=hid AND id='catalog-rice';

  PERFORM public.add_catalog_stock(
    hid,
    gen_random_uuid(),
    '{"productId":"catalog-rice"}'::jsonb
  );

  IF (
    SELECT count(*) FROM public.household_items
    WHERE household_id=hid AND kind='stock'
  ) <> 2 THEN
    RAISE EXCEPTION 'Different sizes were merged';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.household_items
    WHERE household_id=hid AND kind='stock'
      AND data @> '{
        "closed":1,
        "opened":0,
        "packSize":500,
        "packUnit":"g",
        "productId":"catalog-rice"
      }'::jsonb
  ) THEN
    RAISE EXCEPTION 'New package metadata missing';
  END IF;

  -- Equivalent units must match the existing package.

  UPDATE public.household_items
  SET data=data || '{"packSize":1,"unit":"kg"}'::jsonb
  WHERE household_id=hid AND id='catalog-rice';

  PERFORM public.add_catalog_stock(
    hid,
    gen_random_uuid(),
    '{"productId":"catalog-rice"}'::jsonb
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id=hid AND id='stock-rice';

  IF actual->'closed' IS DISTINCT FROM '6'::jsonb
     OR actual->'packSize' IS DISTINCT FROM '1000'::jsonb
     OR actual->'openedRemaining' IS DISTINCT FROM '330'::jsonb
  THEN
    RAISE EXCEPTION 'Equivalent package units failed';
  END IF;

  -- Nonmembers must not access the workflow.

  PERFORM set_config(
    'request.jwt.claim.sub',
    gen_random_uuid()::text,
    true
  );

  BEGIN
    PERFORM public.add_catalog_stock(
      hid,
      gen_random_uuid(),
      '{"productId":"catalog-rice"}'::jsonb
    );

    RAISE EXCEPTION 'Nonmember catalog operation accepted';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

END;
$test$;

ROLLBACK;

SELECT
  'PASS: RECIPE-03 catalog enrichment, purchases, package compatibility and replay'
  AS result;
