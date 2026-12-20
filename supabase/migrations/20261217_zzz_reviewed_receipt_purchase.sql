-- BUG-143 (09): use one locked stock-credit implementation for manual
-- purchases and reviewed receipts. Legacy v1 writes only; no storage activation.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public._credit_reviewed_purchase_line(hid uuid, p_new_stock_id text,
  p_movement_id text, expected jsonb, target jsonb, p_packages jsonb, p_note text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  shopping jsonb;
  stock jsonb;
  location_name text;
  shopping_id text := expected->>'id';
  stock_id text := target->>'stockId';
  linked boolean := coalesce(expected ? 'stockId',false);
  automatic boolean := coalesce(expected ? 'automatic',false);
  records jsonb;
  packages numeric;
  remaining numeric;
  closed_count numeric;
  opened_count numeric;
  movement jsonb;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF jsonb_typeof(target) IS DISTINCT FROM 'object' OR NOT (target ?& ARRAY['stockId','name','locationId','unit','packSize','packUnit','expiry'])
    OR target - ARRAY['stockId','name','locationId','unit','packSize','packUnit','expiry'] <> '{}'::jsonb
    OR jsonb_typeof(target->'stockId') NOT IN ('null','string')
    OR jsonb_typeof(target->'name') IS DISTINCT FROM 'string'
    OR btrim(target->>'name')='' OR length(target->>'name')>300
    OR jsonb_typeof(target->'locationId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(target->'unit') IS DISTINCT FROM 'string'
    OR jsonb_typeof(target->'expiry') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid reviewed purchase' USING ERRCODE='22023';
  END IF;
  IF expected IS NOT NULL AND (jsonb_typeof(expected) IS DISTINCT FROM 'object'
    OR NOT (expected ?& ARRAY['id','name','qty','unit','done'])
    OR expected - ARRAY['id','name','qty','unit','done','stockId','automatic'] <> '{}'::jsonb
    OR jsonb_typeof(expected->'id') IS DISTINCT FROM 'string'
    OR jsonb_typeof(expected->'name') IS DISTINCT FROM 'string'
    OR jsonb_typeof(expected->'done') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(expected->'unit') NOT IN ('null','string')
    OR btrim(coalesce(shopping_id,''))='' OR shopping_id ~ '^(bought:|check:|dismiss:)'
    ) THEN RAISE EXCEPTION 'Invalid shopping expectation' USING ERRCODE='22023'; END IF;
  IF (linked AND (jsonb_typeof(expected->'stockId') IS DISTINCT FROM 'string'
      OR btrim(coalesce(expected->>'stockId',''))='' OR expected->>'stockId' IS DISTINCT FROM stock_id
      OR expected->'done' IS DISTINCT FROM 'false'::jsonb OR expected->>'unit' IS DISTINCT FROM target->>'unit'))
    OR (automatic AND (NOT linked OR expected->'automatic' IS DISTINCT FROM 'true'::jsonb OR shopping_id IS DISTINCT FROM 'auto:'||stock_id)) THEN
    RAISE EXCEPTION 'Invalid linked shopping target' USING ERRCODE='22023';
  END IF;
  packages := public._inventory_number(p_packages,max_safe,true);
  remaining := public._reviewed_purchase_remaining(coalesce(expected,jsonb_build_object('qty',1,'unit',target->>'unit')),target,packages);

  IF expected IS NOT NULL THEN
    SELECT i.data INTO shopping FROM public.household_items i WHERE i.household_id=hid AND i.kind='shopping' AND i.id=shopping_id;
    IF automatic THEN
      -- Derived requirements depend on confirmed stock and the live cooking
      -- plan, not an old materialized shopping row. Household locking
      -- serializes changes to these source records and user decisions.
      IF (shopping IS NOT NULL AND (shopping->'auto' IS DISTINCT FROM 'true'::jsonb
            OR shopping->>'stockId' IS DISTINCT FROM stock_id))
        OR expected->>'name' IS DISTINCT FROM target->>'name'
        OR NOT EXISTS (SELECT 1 FROM public._shopping_requirements_for_checks(hid) r
          WHERE r.requirement_id=shopping_id AND r.quantity=(expected->>'qty')::numeric
            AND r.unit_name IS NOT DISTINCT FROM expected->>'unit')
        OR EXISTS (SELECT 1 FROM public.household_items d WHERE d.household_id=hid AND d.kind='shopping'
          AND d.id='dismiss:'||shopping_id AND d.data->>'dismissalFor'=shopping_id
          AND public._shopping_number(d.data->'dismissedUntil',0)>extract(epoch FROM statement_timestamp())*1000) THEN
        RAISE EXCEPTION 'Shopping requirement changed; review again' USING ERRCODE='PT409';
      END IF;
    ELSIF shopping IS NULL OR shopping->'auto'='true'::jsonb
      OR nullif(shopping->>'stockId','') IS DISTINCT FROM expected->>'stockId'
      OR coalesce(shopping->>'checkedFor','')<>'' OR coalesce(shopping->>'dismissalFor','')<>''
      OR shopping->>'name' IS DISTINCT FROM expected->>'name'
      OR public._shopping_number(shopping->'qty',-1) IS DISTINCT FROM (expected->>'qty')::numeric
      OR ((NOT linked OR shopping_id LIKE 'restock:%' OR nullif(shopping->>'unit','') IS NOT NULL) AND nullif(shopping->>'unit','') IS DISTINCT FROM expected->>'unit')
      OR coalesce(shopping->'done','false'::jsonb) IS DISTINCT FROM expected->'done' THEN
      RAISE EXCEPTION 'Shopping item changed; review again' USING ERRCODE='PT409';
    END IF;
  END IF;
  SELECT i.data->>'name' INTO location_name FROM public.household_items i
    WHERE i.household_id=hid AND i.kind='cat' AND i.id=target->>'locationId';
  IF NOT FOUND OR btrim(coalesce(location_name,''))='' OR
    (SELECT count(*) FROM public.household_items i WHERE i.household_id=hid AND i.kind='cat' AND i.data->>'name'=location_name)<>1 THEN
    RAISE EXCEPTION 'Storage location unavailable' USING ERRCODE='PT409';
  END IF;
  IF stock_id IS NOT NULL THEN
    SELECT i.data INTO stock FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' AND i.id=stock_id;
    IF NOT FOUND OR stock->>'name' IS DISTINCT FROM target->>'name'
      OR stock->>'location' IS DISTINCT FROM location_name OR stock->>'unit' IS DISTINCT FROM target->>'unit'
      OR coalesce(stock->'packSize','null'::jsonb) IS DISTINCT FROM target->'packSize'
      OR coalesce(stock->'packUnit','null'::jsonb) IS DISTINCT FROM target->'packUnit'
      OR coalesce(stock->>'expiry','') IS DISTINCT FROM target->>'expiry' THEN
      RAISE EXCEPTION 'Stock target changed; review again' USING ERRCODE='PT409';
    END IF;
    closed_count := public._inventory_number(stock->'closed',max_safe,true);
    opened_count := public._inventory_number(stock->'opened',max_safe,true);
    IF closed_count+opened_count+packages>max_safe THEN RAISE EXCEPTION 'Stock overflow' USING ERRCODE='22023'; END IF;
    stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count+packages));
    UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
  ELSE
    IF target->>'expiry'<>'' OR EXISTS (SELECT 1 FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='stock' AND i.data->>'location'=location_name
        AND lower(btrim(i.data->>'name'))=lower(btrim(target->>'name'))) THEN
      RAISE EXCEPTION 'Select existing stock or review new placement' USING ERRCODE='PT409';
    END IF;
    stock_id := p_new_stock_id;
    stock := jsonb_build_object('id',stock_id,'name',btrim(target->>'name'),'location',location_name,
      'unit',target->>'unit','packSize',target->'packSize','packUnit',target->'packUnit',
      'closed',packages,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,
      'min',0,'notes','','expiry','','ean','');
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL);
  END IF;
  IF expected IS NOT NULL THEN
    IF automatic THEN
      -- Do not persist a residual derived requirement: project it from the
      -- new stock. Preserve old completed history if one still exists.
      DELETE FROM public.household_items i WHERE i.household_id=hid AND i.kind='shopping' AND i.id=shopping_id
        AND i.data->'auto'='true'::jsonb AND i.data->'done' IS DISTINCT FROM 'true'::jsonb;
    ELSIF remaining=0 THEN
      DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=shopping_id AND i.kind='shopping';
    ELSE
      UPDATE public.household_items i SET data=jsonb_set(jsonb_set(shopping,'{qty}',to_jsonb(remaining)),'{done}','false'::jsonb),client=NULL
        WHERE i.household_id=hid AND i.id=shopping_id AND i.kind='shopping';
    END IF;
  END IF;
  movement := public._inventory_workflow_movement(hid,p_movement_id,stock,'stock',packages,'in',p_note);
  records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),
    movement);
  IF expected IS NOT NULL THEN
    records := records || jsonb_build_array(jsonb_build_object('id',shopping_id,'kind','shopping'));
  END IF;
  IF linked THEN
    DELETE FROM public.household_items i WHERE i.household_id=hid AND i.kind='shopping'
      AND i.id='check:'||shopping_id AND i.data->>'checkedFor'=shopping_id;
    -- The client reconciles both existing and absent rows, including a
    -- check cleared by the same transaction.
    records := records || jsonb_build_array(jsonb_build_object('id','check:'||shopping_id,'kind','shopping'));
  END IF;
  RETURN jsonb_build_object('records',records,'addedPackages',packages,
    'remainingQuantity',CASE WHEN expected IS NULL THEN NULL ELSE remaining END);
END;
$$;
REVOKE ALL ON FUNCTION public._credit_reviewed_purchase_line(uuid,text,text,jsonb,jsonb,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.confirm_reviewed_shopping_purchase(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  hid uuid := p_household_id;
  op uuid := p_operation_id;
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  credit jsonb;
  result_data jsonb;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF op IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['shopping','target','packages'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'shopping') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid reviewed purchase' USING ERRCODE='22023';
  END IF;
  -- Use the same idempotency ledger and household lock as other inventory RPCs.
  request_data := jsonb_build_object('action','confirm_reviewed_shopping_purchase','payload',p_payload);
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(hid,op,actor,request_data) ON CONFLICT ON CONSTRAINT inventory_operations_pkey DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o WHERE o.household_id=hid AND o.operation_id=op;
    IF previous.actor_id<>actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF previous.result IS NULL THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='XX000'; END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=hid FOR NO KEY UPDATE;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind IN ('stock','shopping','cat') ORDER BY i.id FOR UPDATE;
  credit := public._credit_reviewed_purchase_line(hid,'reviewed-stock:'||op,
    'workflow:'||op||':1',p_payload->'shopping',p_payload->'target',p_payload->'packages','Eingekauft (Einkaufsliste)');
  result_data := credit || jsonb_build_object('action','confirm_reviewed_shopping_purchase','replayed',false,
    'used','[]'::jsonb,'missing','[]'::jsonb);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op;
  RETURN result_data;
END;
$$;

CREATE FUNCTION public.register_reviewed_receipt_purchase(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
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
  line_no integer;
  grouped_packages numeric;
  cents numeric;
  total_cents numeric;
  sum_cents numeric := 0;
  credit jsonb;
  purchase_id text;
  records jsonb := '[]'::jsonb;
  line_results jsonb := '[]'::jsonb;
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
      OR line - ARRAY['description','sourceDescription','kind','amountCents','destination','target','shopping','packages'] <> '{}'::jsonb
      OR jsonb_typeof(line->'description') IS DISTINCT FROM 'string'
      OR btrim(line->>'description') = '' OR length(line->>'description') > 300
      OR jsonb_typeof(line->'sourceDescription') IS DISTINCT FROM 'string'
      OR length(line->>'sourceDescription') > 300
      OR coalesce(line->>'kind','') NOT IN ('product','deposit','discount','return','other')
      OR coalesce(line->>'destination','') NOT IN ('stock','expense')
      OR jsonb_typeof(line->'amountCents') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid receipt line' USING ERRCODE = '22023';
    END IF;
    cents := (line->>'amountCents')::numeric;
    IF cents <> trunc(cents) OR abs(cents) > max_safe
      OR (line->>'kind' = 'product' AND cents < 0)
      OR (line->>'kind' <> 'product' AND line->>'destination' <> 'expense')
      OR (line->>'destination' = 'expense' AND line ?| ARRAY['target','shopping','packages'])
      OR (line->>'destination' = 'stock' AND (NOT (line ?& ARRAY['target','shopping','packages'])
        OR jsonb_typeof(line->'shopping') NOT IN ('object','null'))) THEN
      RAISE EXCEPTION 'Invalid receipt amount or destination' USING ERRCODE = '22023';
    END IF;
    sum_cents := sum_cents + cents;
  END LOOP;
  IF sum_cents <> total_cents THEN
    RAISE EXCEPTION 'Receipt total does not reconcile' USING ERRCODE = '22023';
  END IF;

  -- Preserve the ledger's receipt family so older queued receipt imports
  -- also detect this fingerprint. A versioned request cannot replay as legacy.
  request_data := jsonb_build_object('action','register_receipt_purchase','contract','reviewed-v1','payload',p_payload);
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
  PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind IN ('stock','shopping','cat') ORDER BY i.id FOR UPDATE;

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


  -- Every individual acquisition must be a positive whole number, even
  -- when multiple lines are grouped into one shopping allocation.
  FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'items') WHERE value->>'destination'='stock' LOOP
    IF public._inventory_number(line->'packages',max_safe,true)<=0 THEN
      RAISE EXCEPTION 'Invalid acquired packages' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_payload->'items') x
    WHERE jsonb_typeof(x->'shopping')='object'
    GROUP BY x->'shopping'->>'id'
    HAVING count(DISTINCT x->'shopping')>1 OR count(DISTINCT x->'target')>1
  ) THEN RAISE EXCEPTION 'Shopping lines must share the same target and expectation' USING ERRCODE='22023'; END IF;

  -- Resolve virtual requirements before credits to the same stock change
  -- their quantities. Group repeated, explicitly identical shopping matches
  -- while retaining every original receipt line in the fingerprint.
  FOR line,line_no,grouped_packages IN
    SELECT (jsonb_agg(value ORDER BY ordinality)->0),min(ordinality)::integer,sum((value->>'packages')::numeric)
      FROM jsonb_array_elements(p_payload->'items') WITH ORDINALITY
      WHERE value->>'destination'='stock'
      GROUP BY CASE WHEN jsonb_typeof(value->'shopping')='object' THEN 'shopping:'||(value->'shopping'->>'id')
        ELSE 'line:'||ordinality END
      ORDER BY CASE WHEN bool_or(value->'shopping'->'automatic'='true'::jsonb) THEN 0 ELSE 1 END,min(ordinality)
  LOOP
    credit := public._credit_reviewed_purchase_line(hid,'reviewed-stock:'||op||':'||line_no,
      'workflow:'||op||':'||line_no,nullif(line->'shopping','null'::jsonb),line->'target',to_jsonb(grouped_packages),'Eingekauft (Kassenbon)');
    records := records || (credit->'records');
    line_results := line_results || jsonb_build_array(jsonb_build_object('line',line_no,'addedPackages',credit->'addedPackages',
      'remainingQuantity',credit->'remainingQuantity'));
  END LOOP;
  -- One expense for the full paid total: never count product lines a second time.
  purchase_id := 'receipt:'||op::text;
  INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,purchase_id,'purchase',
    jsonb_build_object('id',purchase_id,'date',day_text,'shop',shop,'name','Kassenbon','qty',1,'price',total_cents/100,
      'usual',0,'saving',0,'receiptFingerprint',fingerprint),NULL);
  records := records || jsonb_build_array(jsonb_build_object('id',purchase_id,'kind','purchase'));
  -- The existing deferred shopping reconciliation trigger runs for stock changes.
  SELECT coalesce(jsonb_agg(DISTINCT value),'[]'::jsonb) INTO records FROM jsonb_array_elements(records);
  result_data := jsonb_build_object('action','register_reviewed_receipt_purchase','records',records,'used','[]'::jsonb,
    'missing','[]'::jsonb,'replayed',false,'receiptFingerprint',fingerprint,'lineResults',line_results);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op;
  RETURN result_data;
END;
$function$;
REVOKE ALL ON FUNCTION public.register_reviewed_receipt_purchase(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_reviewed_receipt_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
