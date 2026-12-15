-- RECIPE-03 (#128): catalog package metadata and stock enrichment.
-- Preserve the existing atomic purchase and inventory contracts.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._normalize_catalog_package(product jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  size_value numeric;
  unit_value text;
  unknown_package constant jsonb :=
    '{"packSize":null,"packUnit":null}'::jsonb;
BEGIN
  IF jsonb_typeof(product->'packSize')
     IS DISTINCT FROM 'number' THEN
    RETURN unknown_package;
  END IF;

  size_value := (product->>'packSize')::numeric;
  unit_value := lower(btrim(product->>'unit'));

  IF size_value <= 0 THEN
    RETURN unknown_package;
  END IF;

  CASE unit_value
    WHEN 'kg' THEN
      size_value := size_value * 1000;
      unit_value := 'g';
    WHEN 'l' THEN
      size_value := size_value * 1000;
      unit_value := 'ml';
    WHEN 'g' THEN NULL;
    WHEN 'ml' THEN NULL;
    WHEN 'stk' THEN unit_value := 'Stk';
    WHEN 'stueck' THEN unit_value := 'Stk';
    WHEN 'stück' THEN unit_value := 'Stk';
    ELSE RETURN unknown_package;
  END CASE;

  IF size_value > 9007199254740991
     OR (
       unit_value='Stk'
       AND trunc(size_value)<>size_value
     ) THEN
    RETURN unknown_package;
  END IF;

  RETURN jsonb_build_object(
    'packSize',size_value,
    'packUnit',unit_value
  );
END;
$function$;

REVOKE ALL ON FUNCTION
  public._normalize_catalog_package(jsonb)
FROM PUBLIC, anon, authenticated, service_role;


CREATE FUNCTION public._add_catalog_product_to_stock(
  hid uuid,
  product jsonb,
  amount numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  candidate record;
  metadata jsonb;
  stock jsonb;
  selected_stock jsonb;
  legacy_stock jsonb;
  selected_id text;
  legacy_id text;
  selected_count integer := 0;
  legacy_count integer := 0;
  closed_count numeric;
  stock_id text;
  product_id text := nullif(product->>'id','');
  product_ean text := nullif(product->>'ean','');
  existing_id text;
  existing_ean text;
  same_identity boolean;
  missing_metadata boolean;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF amount IS NULL OR amount <= 0
     OR amount > max_safe
     OR trunc(amount) <> amount THEN
    RAISE EXCEPTION 'Invalid package quantity'
      USING ERRCODE='22023';
  END IF;

  IF product_id IS NULL
     OR btrim(coalesce(product->>'name',''))=''
     OR btrim(coalesce(product->>'defaultLocation',''))='' THEN
    RAISE EXCEPTION 'Invalid catalog identity'
      USING ERRCODE='22023';
  END IF;

  metadata := public._normalize_catalog_package(product);

  -- The calling workflow already locks the household and
  -- its stock rows before invoking this internal helper.

  FOR candidate IN
    SELECT i.id,i.data
    FROM public.household_items i
    WHERE i.household_id=hid
      AND i.kind='stock'
      AND i.data->>'location'=product->>'defaultLocation'
    ORDER BY i.id
    FOR UPDATE
  LOOP
    stock := candidate.data;

    existing_id := nullif(stock->>'productId','');
    existing_ean := nullif(stock->>'ean','');

    IF existing_ean IS NOT NULL
       AND product_ean IS NOT NULL
       AND existing_ean<>product_ean THEN
      CONTINUE;
    END IF;

    IF existing_id IS NOT NULL
       AND existing_id<>product_id THEN
      CONTINUE;
    END IF;

    same_identity := coalesce(
      existing_id=product_id
      OR existing_ean=product_ean
      OR (
        existing_id IS NULL
        AND existing_ean IS NULL
        AND stock->>'name'=product->>'name'
      ),
      false
    );

    IF NOT same_identity THEN
      CONTINUE;
    END IF;

    missing_metadata :=
      stock->>'packSize' IS NULL
      AND stock->>'packUnit' IS NULL;

    IF coalesce(stock->'packSize','null'::jsonb)
         = metadata->'packSize'
       AND coalesce(stock->'packUnit','null'::jsonb)
         = metadata->'packUnit' THEN

      selected_count := selected_count + 1;
      selected_stock := stock;
      selected_id := candidate.id;

    ELSIF missing_metadata THEN

      legacy_count := legacy_count + 1;
      legacy_stock := stock;
      legacy_id := candidate.id;

    END IF;
  END LOOP;

  IF selected_count=1 THEN
    stock := selected_stock;
    stock_id := selected_id;

  ELSIF selected_count=0 AND legacy_count=1 THEN
    stock := legacy_stock;
    stock_id := legacy_id;

  ELSE
    stock := NULL;
  END IF;

  IF stock IS NOT NULL THEN
    closed_count := public._inventory_number(
      stock->'closed',max_safe,true
    );

    IF closed_count+amount > max_safe THEN
      RAISE EXCEPTION 'Invalid stock total'
        USING ERRCODE='22023';
    END IF;

    stock := jsonb_set(
      stock,
      '{closed}',
      to_jsonb(closed_count+amount)
    );

    IF nullif(stock->>'productId','') IS NULL THEN
      stock := stock || jsonb_build_object(
        'productId',product_id
      );
    END IF;

    IF nullif(stock->>'ean','') IS NULL
       AND product_ean IS NOT NULL THEN
      stock := stock || jsonb_build_object(
        'ean',product_ean
      );
    END IF;

    IF stock->>'packSize' IS NULL
       AND stock->>'packUnit' IS NULL
       AND metadata->>'packSize' IS NOT NULL THEN

      stock := stock || metadata ||
        jsonb_build_object(
          'openedRemaining',NULL,
          'remainingEstimated',false
        );

    END IF;

    PERFORM public._validate_stock_package_metadata(stock);

    UPDATE public.household_items i
    SET data=stock,client=NULL
    WHERE i.household_id=hid
      AND i.id=stock_id
      AND i.kind='stock';

  ELSE

    stock_id := gen_random_uuid()::text;

    stock := jsonb_build_object(
      'id',stock_id,
      'productId',product_id,
      'name',product->>'name',
      'location',product->>'defaultLocation',
      'closed',amount,
      'opened',0,
      'unit','Packungen',
      'expiry','',
      'notes','',
      'min',0,
      'ean',coalesce(product_ean,''),
      'openedRemaining',NULL,
      'remainingEstimated',false
    ) || metadata;

    PERFORM public._validate_stock_package_metadata(stock);

    INSERT INTO public.household_items(
      household_id,id,kind,data,client
    )
    VALUES(hid,stock_id,'stock',stock,NULL);

  END IF;

  RETURN stock;
END;
$function$;

REVOKE ALL ON FUNCTION
  public._add_catalog_product_to_stock(uuid,jsonb,numeric)
FROM PUBLIC, anon, authenticated, service_role;


-- Replace only the two existing catalog-to-stock blocks.
-- Keep pricing, movement, locking and operation receipts.

DO $migration$
DECLARE
  workflow regprocedure :=
    'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'
    ::regprocedure;

  definition text := pg_get_functiondef(workflow);

  old_block constant text := $original$SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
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
    END IF;$original$;

  new_block constant text := $replacement$stock := public._add_catalog_product_to_stock(hid,product,amount);
    stock_id := stock->>'id';$replacement$;

  old_indented text :=
    replace(old_block,E'\n',E'\n  ');

  new_indented text :=
    replace(new_block,E'\n',E'\n  ');

BEGIN
  IF strpos(
    definition,
    'public._validate_stock_package_metadata(stock)'
  )=0 THEN
    RAISE EXCEPTION
      'Stock package workflow migration is missing';
  END IF;

  IF length(definition) -
       length(replace(definition,old_block,''))
       <> length(old_block)
     OR length(definition) -
       length(replace(definition,old_indented,''))
       <> length(old_indented) THEN
    RAISE EXCEPTION
      'Unexpected catalog stock workflow version';
  END IF;

  definition := replace(
    definition,old_block,new_block
  );

  definition := replace(
    definition,old_indented,new_indented
  );

  EXECUTE definition;

  IF (
    length(pg_get_functiondef(workflow)) -
    length(replace(
      pg_get_functiondef(workflow),
      'public._add_catalog_product_to_stock(hid,product,amount)',
      ''
    ))
  ) <> 2 * length(
    'public._add_catalog_product_to_stock(hid,product,amount)'
  ) THEN
    RAISE EXCEPTION
      'Both catalog workflows must use the shared helper';
  END IF;
END;
$migration$;

COMMIT;

SELECT
  'PASS: RECIPE-03 catalog stock workflows installed'
  AS result;
