-- RECIPE-03 (#128): full function definitions, no runtime text replacements.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._normalize_catalog_package(product jsonb)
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
  IF product->'packSizeKnown' = 'false'::jsonb THEN
    RETURN unknown_package;
  END IF;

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
    WHEN U&'st\00FCck' THEN unit_value := 'Stk';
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

CREATE OR REPLACE FUNCTION public.register_receipt_purchase(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  hid uuid := p_household_id;
  op uuid := p_operation_id;
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  shop text;
  day_text text;
  fingerprint text;
  line jsonb;
  line_no integer := 0;
  cents numeric;
  total_cents numeric;
  sum_cents numeric := 0;
  product_id text;
  new_products jsonb := '{}'::jsonb;
  new_product_key text;
  product jsonb;
  product_name text;
  stock_id text;
  stock jsonb;
  stock_count bigint;
  package_metadata jsonb;
  matched_stock_id text;
  location_name text;
  stock_unit text;
  receipt_unit text;
  quantity numeric;
  pack_count numeric;
  measured_size numeric;
  catalog_size numeric;
  catalog_unit text;
  price numeric;
  aliases jsonb;
  alias_description text;
  other_product record;
  history jsonb;
  purchase_id text;
  records jsonb := '[]'::jsonb;
  result_data jsonb;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = hid AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  IF op IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['retailer','date','totalCents','items','allowDuplicate'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'retailer') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_payload->'date') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_payload->'totalCents') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array'
    OR (p_payload ? 'allowDuplicate' AND jsonb_typeof(p_payload->'allowDuplicate') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'Invalid receipt payload' USING ERRCODE = '22023';
  END IF;
  shop := btrim(p_payload->>'retailer');
  day_text := p_payload->>'date';
  total_cents := (p_payload->>'totalCents')::numeric;
  IF shop = '' OR length(shop) > 200 OR day_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR total_cents <> trunc(total_cents) OR abs(total_cents) > max_safe
    OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid receipt header' USING ERRCODE = '22023';
  END IF;
  IF to_char(day_text::date,'YYYY-MM-DD') <> day_text THEN
    RAISE EXCEPTION 'Invalid receipt date' USING ERRCODE = '22023';
  END IF;
  -- Validate amounts before writes, including negative expenses and discounts.
  FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
    IF jsonb_typeof(line) IS DISTINCT FROM 'object'
      OR line - ARRAY['description','sourceDescription','kind','amountCents','destination','productId','quantity','unit','location'] <> '{}'::jsonb
      OR jsonb_typeof(line->'description') IS DISTINCT FROM 'string'
      OR btrim(line->>'description') = '' OR length(line->>'description') > 300
      OR jsonb_typeof(line->'sourceDescription') IS DISTINCT FROM 'string'
      OR length(line->>'sourceDescription') > 300
      OR coalesce(line->>'kind','') NOT IN ('product','deposit','discount','return','other')
      OR coalesce(line->>'destination','') NOT IN ('existing','new','expense')
      OR jsonb_typeof(line->'amountCents') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid receipt line' USING ERRCODE = '22023';
    END IF;
    cents := (line->>'amountCents')::numeric;
    IF cents <> trunc(cents) OR abs(cents) > max_safe
      OR (line->>'kind' = 'product' AND cents < 0)
      OR (line->>'kind' <> 'product' AND line->>'destination' <> 'expense')
      OR (line->>'destination' = 'expense' AND line ?| ARRAY['productId','quantity','unit','location']) THEN
      RAISE EXCEPTION 'Invalid receipt amount or destination' USING ERRCODE = '22023';
    END IF;
    sum_cents := sum_cents + cents;
  END LOOP;
  IF sum_cents <> total_cents THEN
    RAISE EXCEPTION 'Receipt total does not reconcile' USING ERRCODE = '22023';
  END IF;

  request_data := jsonb_build_object('action','register_receipt_purchase','payload',p_payload);
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES (hid,op,actor,request_data) ON CONFLICT (household_id,operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o
      WHERE o.household_id=hid AND o.operation_id=op;
    IF previous.actor_id <> actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE = '22023';
    END IF;
    IF previous.result IS NULL THEN
      RAISE EXCEPTION 'Operation result missing' USING ERRCODE = 'XX000';
    END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;

  -- Same serialization and stock lock order as existing inventory workflows.
  PERFORM 1 FROM public.households h WHERE h.id=hid FOR NO KEY UPDATE;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' ORDER BY i.id FOR UPDATE;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='catalog' ORDER BY i.id FOR UPDATE;

  -- A content fingerprint is a duplicate warning, not proof of receipt identity.
  -- Exclude user-selected destinations and product IDs; preserve repeated lines.
  SELECT md5(jsonb_build_array(lower(shop),day_text,total_cents,
    jsonb_agg(signature ORDER BY signature))::text) INTO fingerprint
  FROM (
    SELECT jsonb_build_array(lower(regexp_replace(btrim(coalesce(nullif(value->>'sourceDescription',''),value->>'description')),'[[:space:]]+',' ','g')),
      (value->>'amountCents')::numeric) AS signature
    FROM jsonb_array_elements(p_payload->'items')
  ) AS signatures;
  IF NOT coalesce((p_payload->>'allowDuplicate')::boolean,false) AND EXISTS (
    SELECT 1 FROM public.inventory_operations o WHERE o.household_id=hid
      AND o.request->>'action'='register_receipt_purchase'
      AND o.result->>'receiptFingerprint'=fingerprint
  ) THEN
    RAISE EXCEPTION 'Possible duplicate receipt; explicit confirmation required' USING ERRCODE = 'PT409';
  END IF;

  FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
    line_no := line_no + 1;
    IF line->>'destination' = 'expense' THEN CONTINUE; END IF;
    location_name := btrim(coalesce(line->>'location',''));
    receipt_unit := coalesce(line->>'unit','');
    IF location_name = '' OR NOT EXISTS (
      SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='cat' AND i.data->>'name'=location_name
    ) OR receipt_unit NOT IN ('Packungen','Dosen',U&'Gl\00E4ser','Beutel',U&'St\00FCck','Kartons','g','kg','ml','l') THEN
      RAISE EXCEPTION 'Invalid receipt stock location or unit' USING ERRCODE = '22023';
    END IF;
    quantity := public._inventory_number(line->'quantity',max_safe/1000,false);
    IF quantity <= 0 OR quantity <> round(quantity,3) THEN
      RAISE EXCEPTION 'Invalid receipt quantity' USING ERRCODE = '22023';
    END IF;
    measured_size := CASE WHEN receipt_unit IN ('kg','l') THEN quantity*1000
      WHEN receipt_unit IN ('g','ml') THEN quantity ELSE NULL END;
    IF measured_size IS NULL AND quantity <> trunc(quantity) THEN
      RAISE EXCEPTION 'Invalid receipt pack count' USING ERRCODE = '22023';
    END IF;
    cents := (line->>'amountCents')::numeric;
    IF line->>'destination'='existing' THEN
      product_id := line->>'productId';
      SELECT i.data INTO product FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='catalog' AND i.id=product_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Catalog product no longer exists' USING ERRCODE = 'PT409'; END IF;
      catalog_size := public._inventory_number(product->'packSize',max_safe,false);
      catalog_unit := product->>'unit';
      IF catalog_size <= 0 OR coalesce(catalog_unit,'') NOT IN ('g','ml','Stk') THEN
        RAISE EXCEPTION 'Invalid catalog pack size or unit' USING ERRCODE = '22023';
      END IF;
      IF measured_size IS NOT NULL THEN
        IF catalog_unit <> (CASE WHEN receipt_unit IN ('kg','g') THEN 'g' ELSE 'ml' END) THEN
          RAISE EXCEPTION 'Receipt measurement does not match catalog unit' USING ERRCODE = 'PT409';
        END IF;
        pack_count := measured_size/catalog_size;
        IF pack_count <> trunc(pack_count) OR pack_count < 1 THEN
          RAISE EXCEPTION 'Measured quantity cannot be converted into whole catalog packs; review line' USING ERRCODE = 'PT409';
        END IF;
      ELSE pack_count := quantity;
      END IF;
    ELSE
      IF line ? 'productId' THEN RAISE EXCEPTION 'Unexpected new product ID' USING ERRCODE = '22023'; END IF;
      catalog_size := coalesce(measured_size,1);
      catalog_unit := CASE WHEN receipt_unit IN ('kg','g') THEN 'g' WHEN receipt_unit IN ('l','ml') THEN 'ml' ELSE 'Stk' END;
      pack_count := CASE WHEN measured_size IS NULL THEN quantity ELSE 1 END;
      -- Reuse only products explicitly created in this receipt, with matching
      -- reviewed name, stock unit and pack size. Never guess across the catalog.
      new_product_key := jsonb_build_array(
        lower(regexp_replace(btrim(line->>'description'),'[[:space:]]+',' ','g')),
        receipt_unit, trim_scale(catalog_size))::text;
      product_id := new_products->>new_product_key;
      IF product_id IS NULL THEN
        product_id := gen_random_uuid()::text;
        price := round(cents/100/pack_count,2);
        product := jsonb_build_object('id',product_id,'name',btrim(line->>'description'),
          'packSize',catalog_size,'unit',catalog_unit,'packSizeKnown',measured_size IS NOT NULL,'defaultLocation',location_name,
          'usualPrice',price,'bestPrice',price,'targetPrice',price,'bought8Weeks',0,'ean','','priceHistory','[]'::jsonb);
        INSERT INTO public.household_items(household_id,id,kind,data,client)
          VALUES(hid,product_id,'catalog',product,NULL);
        new_products := new_products || jsonb_build_object(new_product_key,product_id);
      ELSE
        -- Reload previous line updates, including price history and aliases.
        SELECT i.data INTO STRICT product FROM public.household_items i
          WHERE i.household_id=hid AND i.kind='catalog' AND i.id=product_id;
      END IF;
    END IF;
    product_name := btrim(coalesce(product->>'name',''));
    IF product_name='' OR pack_count > max_safe OR catalog_size*pack_count > max_safe THEN
      RAISE EXCEPTION 'Invalid receipt product' USING ERRCODE = '22023';
    END IF;
    stock_unit := CASE WHEN measured_size IS NULL THEN receipt_unit ELSE 'Packungen' END;
    package_metadata := public._normalize_catalog_package(product);
    WITH candidates AS (
      SELECT i.id, CASE
        WHEN coalesce(i.data->'packSize','null'::jsonb)=package_metadata->'packSize'
         AND coalesce(i.data->'packUnit','null'::jsonb)=package_metadata->'packUnit' THEN 1
        WHEN i.data->>'packSize' IS NULL AND i.data->>'packUnit' IS NULL THEN 2
        ELSE 3 END AS priority
      FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='stock' AND i.data->>'location'=location_name
        AND (coalesce(i.data->>'productId','')='' OR i.data->>'productId'=product_id)
        AND (coalesce(i.data->>'ean','')='' OR coalesce(product->>'ean','')='' OR i.data->>'ean'=product->>'ean')
        AND (i.data->>'productId'=product_id
          OR (nullif(product->>'ean','') IS NOT NULL AND i.data->>'ean'=product->>'ean')
          OR (coalesce(i.data->>'productId','')='' AND coalesce(i.data->>'ean','')='' AND i.data->>'name'=product_name))
    ), compatible AS (SELECT id,priority FROM candidates WHERE priority<3)
    SELECT count(*),min(id) INTO stock_count,matched_stock_id FROM compatible
    WHERE priority=(SELECT min(priority) FROM compatible);
    IF stock_count>1 THEN
      RAISE EXCEPTION 'Ambiguous stock match; review product' USING ERRCODE='PT409';
    END IF;
    SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
    WHERE i.household_id=hid AND i.kind='stock' AND i.id=matched_stock_id FOR UPDATE;
    IF FOUND THEN
      -- Receipt piece counts also represent the existing product's package count.
      IF (measured_size IS NULL AND receipt_unit <> U&'St\00FCck' AND stock->>'unit' IS DISTINCT FROM receipt_unit)
        OR coalesce(stock->>'unit','') NOT IN ('Packungen','Dosen',U&'Gl\00E4ser','Beutel',U&'St\00FCck','Kartons') THEN
        RAISE EXCEPTION 'Receipt stock unit does not match existing stock' USING ERRCODE = 'PT409';
      END IF;
      quantity := public._inventory_number(stock->'closed',max_safe,false) + pack_count;
      PERFORM public._inventory_number(stock->'opened',max_safe,false);
      IF quantity > max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE = '22023'; END IF;
      stock := stock || jsonb_build_object('closed',quantity,'productId',product_id);
      IF stock->>'packSize' IS NULL AND stock->>'packUnit' IS NULL THEN
        stock := stock || package_metadata || jsonb_build_object('openedRemaining',NULL,'remainingEstimated',false);
      END IF;
      IF coalesce(stock->>'ean','')='' AND nullif(product->>'ean','') IS NOT NULL THEN
        stock := stock || jsonb_build_object('ean',product->>'ean');
      END IF;
      PERFORM public._validate_stock_package_metadata(stock);
      UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
    ELSE
      stock_id := gen_random_uuid()::text;
      stock := jsonb_build_object('id',stock_id,'productId',product_id,'name',product_name,
        'location',location_name,'closed',pack_count,'opened',0,'unit',stock_unit,'expiry','','notes','','min',0,'ean',coalesce(product->>'ean',''),
        'openedRemaining',NULL,'remainingEstimated',false) || package_metadata;
      PERFORM public._validate_stock_package_metadata(stock);
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL);
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),
      public._inventory_workflow_movement(hid,'receipt:'||op::text||':'||line_no,stock,'stock',pack_count,'in','Kassenbon: '||shop));

    -- Preserve the actual paid amount and observed size, not a guessed unit price.
    IF cents > 0 THEN
      SELECT coalesce(jsonb_agg(value ORDER BY pos),'[]'::jsonb) INTO history FROM (
        SELECT value,pos FROM jsonb_array_elements(coalesce(product->'priceHistory','[]'::jsonb) ||
          jsonb_build_array(jsonb_build_object('date',day_text,'shop',shop,'price',cents/100,'size',catalog_size*pack_count)))
          WITH ORDINALITY AS h(value,pos) ORDER BY pos DESC LIMIT 150
      ) AS recent;
      price := round(cents/100/pack_count,2);
      product := product || jsonb_build_object('priceHistory',history,'bestPrice',
        least(coalesce(nullif((product->>'bestPrice')::numeric,0),price),price));
    END IF;
    alias_description := lower(regexp_replace(btrim(line->>'sourceDescription'),'[[:space:]]+',' ','g'));
    IF alias_description <> '' AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_payload->'items') AS candidate(value)
      WHERE candidate.value->>'destination' IN ('existing','new')
        AND lower(regexp_replace(btrim(candidate.value->>'sourceDescription'),'[[:space:]]+',' ','g'))=alias_description
        AND (candidate.value->>'destination' IS DISTINCT FROM line->>'destination'
          OR candidate.value->>'productId' IS DISTINCT FROM line->>'productId'
          OR (line->>'destination'='new' AND (
            lower(regexp_replace(btrim(candidate.value->>'description'),'[[:space:]]+',' ','g'))
              IS DISTINCT FROM lower(regexp_replace(btrim(line->>'description'),'[[:space:]]+',' ','g'))
            OR candidate.value->>'unit' IS DISTINCT FROM receipt_unit
            OR (measured_size IS NOT NULL AND candidate.value->'quantity' IS DISTINCT FROM line->'quantity')
          )))
    ) THEN
      -- A confirmed correction replaces earlier mappings for the same retailer/description.
      FOR other_product IN SELECT i.id,i.data FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='catalog' AND i.id<>product_id
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(i.data->'receiptAliases','[]'::jsonb)) a
            WHERE lower(btrim(a->>'retailer'))=lower(shop) AND lower(regexp_replace(btrim(a->>'description'),'[[:space:]]+',' ','g'))=alias_description)
      LOOP
        SELECT coalesce(jsonb_agg(a),'[]'::jsonb) INTO aliases
          FROM jsonb_array_elements(other_product.data->'receiptAliases') a
          WHERE NOT (lower(btrim(a->>'retailer'))=lower(shop) AND lower(regexp_replace(btrim(a->>'description'),'[[:space:]]+',' ','g'))=alias_description);
        UPDATE public.household_items i SET data=jsonb_set(other_product.data,'{receiptAliases}',aliases),client=NULL
          WHERE i.household_id=hid AND i.id=other_product.id;
        records := records || jsonb_build_array(jsonb_build_object('id',other_product.id,'kind','catalog'));
      END LOOP;
      SELECT coalesce(jsonb_agg(a),'[]'::jsonb) INTO aliases FROM jsonb_array_elements(coalesce(product->'receiptAliases','[]'::jsonb)) a
        WHERE NOT (lower(btrim(a->>'retailer'))=lower(shop) AND lower(regexp_replace(btrim(a->>'description'),'[[:space:]]+',' ','g'))=alias_description);
      product := jsonb_set(product,'{receiptAliases}',aliases||jsonb_build_array(jsonb_build_object('retailer',shop,'description',alias_description)));
    END IF;
    UPDATE public.household_items i SET data=product,client=NULL WHERE i.household_id=hid AND i.id=product_id;
    records := records || jsonb_build_array(jsonb_build_object('id',product_id,'kind','catalog'));
  END LOOP;

  -- One expense for the full paid total: never count product lines a second time.
  purchase_id := 'receipt:'||op::text;
  INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,purchase_id,'purchase',
    jsonb_build_object('id',purchase_id,'date',day_text,'shop',shop,'name','Kassenbon','qty',1,'price',total_cents/100,
      'usual',0,'saving',0,'receiptFingerprint',fingerprint),NULL);
  records := records || jsonb_build_array(jsonb_build_object('id',purchase_id,'kind','purchase'));
  -- The existing deferred shopping reconciliation trigger runs for stock changes.
  SELECT coalesce(jsonb_agg(DISTINCT value),'[]'::jsonb) INTO records FROM jsonb_array_elements(records);
  result_data := jsonb_build_object('action','register_receipt_purchase','records',records,'used','[]'::jsonb,
    'missing','[]'::jsonb,'replayed',false,'receiptFingerprint',fingerprint);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op;
  RETURN result_data;
END;
$function$;

COMMIT;
SELECT 'PASS: RECIPE-03 receipt package workflows installed' AS result;
