-- Preserve historical scan identities during migration and recognize them in v2.
-- Additive function updates only: no data rewrite, grant change or cutover.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public._validate_storage_migration_contents(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public._validate_storage_migration_rows(p_household_id, p_source, p_target);
  -- Validate converted expense-only records against their exact source.
  -- Unchanged legacy purchases remain supported during staging.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    CROSS JOIN LATERAL (SELECT s.r->'data' AS old, t.r->'data' AS new) AS d
    WHERE s.r->>'kind' = 'purchase' AND d.old IS DISTINCT FROM d.new
      AND CASE
        WHEN jsonb_typeof(d.old->'price') IS DISTINCT FROM 'number' THEN true
        ELSE (
          d.old->'qty' IS DISTINCT FROM '1'::jsonb
          OR d.old->'usual' IS DISTINCT FROM '0'::jsonb
          OR d.old->'saving' IS DISTINCT FROM '0'::jsonb
          OR jsonb_typeof(d.old->'name') IS DISTINCT FROM 'string'
          OR jsonb_typeof(d.old->'shop') IS DISTINCT FROM 'string'
          OR jsonb_typeof(d.old->'date') IS DISTINCT FROM 'string'
          OR btrim(d.old->>'date') = ''
          OR (d.old->>'price')::numeric < 0
          OR (d.old->>'price')::numeric * 100 > 9007199254740991
          OR trunc((d.old->>'price')::numeric * 100) <> (d.old->>'price')::numeric * 100
          OR d.new - 'retailerId' IS DISTINCT FROM jsonb_build_object(
            'id', d.old->'id', 'date', d.old->'date', 'store', d.old->'shop',
            'description', d.old->'name', 'currency', 'EUR',
            'totalCents', (d.old->>'price')::numeric * 100, 'lines', '[]'::jsonb
          ) || CASE WHEN d.old ? 'receiptFingerprint'
              THEN jsonb_build_object('receiptFingerprint', d.old->'receiptFingerprint')
              ELSE '{}'::jsonb END
          OR NOT (d.new ? 'retailerId')
          OR (d.old ? 'receiptFingerprint' AND (
                jsonb_typeof(d.old->'receiptFingerprint') IS DISTINCT FROM 'string'
                OR coalesce(d.old->>'receiptFingerprint','') !~ '[^[:space:]]'
              ))
          OR (d.old - ARRAY['id','date','shop','name','qty','usual','saving','price','receiptFingerprint']) <> '{}'::jsonb
        )
      END
  ) THEN
    RAISE EXCEPTION 'Invalid historical expense conversion';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
    WHERE t.r->>'kind' = 'retailer'
      AND (
        t.r->>'id' !~ '^retailer-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR jsonb_typeof(t.r->'data'->'name') IS DISTINCT FROM 'string'
        OR btrim(coalesce(t.r->'data'->>'name', '')) = ''
        OR jsonb_typeof(t.r->'data'->'aliases') IS DISTINCT FROM 'array'
        OR ((t.r->'data') - ARRAY['id','name','aliases']) <> '{}'::jsonb
      )
  ) THEN
    RAISE EXCEPTION 'Invalid migration retailer payload';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN t.r->>'kind' = 'retailer' THEN t.r->'data'->'aliases' ELSE '[]'::jsonb END
    ) AS a(alias)
    WHERE jsonb_typeof(a.alias) IS DISTINCT FROM 'string'
      OR btrim(a.alias #>> '{}') = ''
  ) THEN
    RAISE EXCEPTION 'Invalid migration retailer alias';
  END IF;
  -- Converted expenses must reference a retailer in this same target
  -- snapshot, and the original store spelling must be retained as an alias.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE s.r->>'kind' = 'purchase'
      AND s.r->'data' IS DISTINCT FROM t.r->'data'
      AND CASE
        WHEN lower(btrim(s.r->'data'->>'shop')) IN ('', 'andere')
          THEN t.r->'data'->'retailerId' IS DISTINCT FROM 'null'::jsonb
        ELSE NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_target) AS retailer(r)
          WHERE retailer.r->>'kind' = 'retailer'
            AND retailer.r->>'id' = t.r->'data'->>'retailerId'
            AND retailer.r->'data'->'aliases' @> jsonb_build_array(s.r->'data'->'shop')
        )
      END
  ) THEN
    RAISE EXCEPTION 'Invalid historical expense retailer reference';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE (
      s.r->>'kind' IN ('log', 'cook', 'freezer_layout', 'plan')
      OR (s.r->>'kind' = 'shopping' AND s.r->'data'->'done' = 'true'::jsonb)
    ) AND s.r->'data' IS DISTINCT FROM t.r->'data'
  ) THEN
    RAISE EXCEPTION 'Protected historical payload changed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE s.r->>'kind' = 'meal'
      AND ((s.r->'data') - ARRAY['ingredients','recipeIngredients'])
        IS DISTINCT FROM ((t.r->'data') - ARRAY['ingredients','recipeIngredients'])
  ) THEN
    RAISE EXCEPTION 'Protected meal payload changed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_storage_migration_contents(uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_normalized_purchase(p_household_id uuid,p_operation_id uuid,p_purchase jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid:=auth.uid();
 contract public.household_storage_contracts%ROWTYPE;
 prior public.inventory_operations%ROWTYPE;
 new_product jsonb; first_line jsonb;
 retailer_row public.household_items%ROWTYPE; store_name text; store_key text;
 line jsonb; lines jsonb:='[]'; stock_ids jsonb:='[]';
 subtotal numeric:=0; coupon numeric; total numeric;
 purchase_id text:=p_purchase->>'id';
 retailer text:=p_purchase->>'retailerId';
 purchase_result jsonb; header jsonb; stock_id text;
 movement_item jsonb; line_no integer:=0;
BEGIN
 IF actor IS NULL OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
 IF NOT FOUND OR contract.version<>2 OR contract.writes_paused THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
 PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
 SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
 IF FOUND THEN
   IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM p_purchase OR prior.result IS NULL THEN
     RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
   END IF;
   RETURN prior.result;
 END IF;
 IF jsonb_typeof(p_purchase) IS DISTINCT FROM 'object' OR nullif(btrim(purchase_id),'') IS NULL
 OR jsonb_typeof(p_purchase->'id') IS DISTINCT FROM 'string'
 OR jsonb_typeof(p_purchase->'date') IS DISTINCT FROM 'string'
 OR nullif(btrim(p_purchase->>'date'),'') IS NULL
 OR jsonb_typeof(p_purchase->'store') IS DISTINCT FROM 'string'
 OR p_purchase->>'currency' IS DISTINCT FROM 'EUR'
 OR jsonb_typeof(p_purchase->'totalCents') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_purchase->'couponCents') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_purchase->'lines') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Invalid purchase header' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_purchase->'lines') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid line count' USING ERRCODE='22023'; END IF;
 store_name:=p_purchase->>'store';
 store_key:=lower(regexp_replace(btrim(normalize(store_name,NFC)), '[[:space:]]+', ' ', 'g'));
 IF retailer IS NULL AND store_key NOT IN ('','andere') THEN RAISE EXCEPTION 'Retailer required' USING ERRCODE='22023'; END IF;
 IF retailer IS NOT NULL THEN
   IF retailer !~ '^retailer-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR store_key IN ('','andere') THEN RAISE EXCEPTION 'Invalid retailer' USING ERRCODE='22023'; END IF;
   IF EXISTS (
     SELECT 1 FROM public.household_items r
     CROSS JOIN LATERAL jsonb_array_elements_text(r.data->'aliases'||jsonb_build_array(r.data->>'name')) a(alias)
     WHERE r.household_id=p_household_id AND r.kind='retailer' AND r.id<>retailer
       AND lower(regexp_replace(btrim(normalize(a.alias,NFC)), '[[:space:]]+', ' ', 'g'))=store_key
   ) THEN RAISE EXCEPTION 'Retailer alias belongs to another retailer' USING ERRCODE='22023'; END IF;
 END IF;
 total:=(p_purchase->>'totalCents')::numeric; coupon:=(p_purchase->>'couponCents')::numeric;
 IF total<0 OR coupon<0 OR total<>trunc(total) OR coupon<>trunc(coupon) OR total+coupon>9007199254740991 THEN RAISE EXCEPTION 'Invalid purchase total' USING ERRCODE='22023'; END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_purchase->'lines') LOOP
   line:=public._storage_v2_purchase_line(p_household_id,retailer,line);
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'id'=line->>'id') THEN RAISE EXCEPTION 'Duplicate line ID' USING ERRCODE='22023'; END IF;
   subtotal:=subtotal+(line->>'amountCents')::numeric;
   lines:=lines||jsonb_build_array(line);
 END LOOP;
 IF subtotal<>total+coupon THEN RAISE EXCEPTION 'Purchase total mismatch' USING ERRCODE='22023'; END IF;
 -- V1 scans do not have canonical lines. Recognize historical scans (not
 -- manual expenses) even if line descriptions or discount allocation changed.
 -- A same-retailer/date/paid-total match is only a warning; explicit confirmation
 -- is still available for two legitimate same-total purchases.
 IF p_purchase->'allowDuplicate' IS DISTINCT FROM 'true'::jsonb AND EXISTS (
   SELECT 1 FROM public.household_items existing
   WHERE existing.household_id=p_household_id AND existing.kind='purchase'
     AND existing.data->>'date'=p_purchase->>'date'
     AND jsonb_typeof(existing.data->'receiptFingerprint')='string'
     AND existing.data->>'receiptFingerprint' ~ '[^[:space:]]'
     AND CASE WHEN existing.data ? 'totalCents' THEN existing.data->'totalCents'=to_jsonb(total)
              WHEN jsonb_typeof(existing.data->'price')='number' AND existing.data->'qty'='1'::jsonb
                THEN (existing.data->>'price')::numeric * 100=total
              ELSE false END
     AND (
       (retailer IS NOT NULL AND existing.data->>'retailerId'=retailer)
       OR lower(btrim(regexp_replace(normalize(coalesce(existing.data->>'store',existing.data->>'shop'),NFC), '[[:space:]]+', ' ', 'g')))
          =lower(btrim(regexp_replace(normalize(store_name,NFC), '[[:space:]]+', ' ', 'g')))
       OR EXISTS (
         SELECT 1 FROM public.household_items r
         CROSS JOIN LATERAL jsonb_array_elements_text(r.data->'aliases'||jsonb_build_array(r.data->>'name')) a(alias)
         WHERE r.household_id=p_household_id AND r.kind='retailer' AND r.id=retailer
           AND lower(btrim(regexp_replace(normalize(a.alias,NFC), '[[:space:]]+', ' ', 'g')))
              =lower(btrim(regexp_replace(normalize(coalesce(existing.data->>'store',existing.data->>'shop'),NFC), '[[:space:]]+', ' ', 'g')))
       )
     )
 ) THEN RAISE EXCEPTION 'Possible duplicate historical receipt; explicit confirmation required' USING ERRCODE='PT409'; END IF;
 -- Compare the receipt content independently of line order and inventory assignments.
 IF p_purchase->'allowDuplicate' IS DISTINCT FROM 'true'::jsonb AND EXISTS (
   SELECT 1 FROM public.household_items existing
   WHERE existing.household_id=p_household_id AND existing.kind='purchase'
     AND existing.data->>'date'=p_purchase->>'date'
     AND existing.data->'totalCents'=to_jsonb(total)
     AND existing.data->>'retailerId' IS NOT DISTINCT FROM retailer
     AND (retailer IS NOT NULL OR lower(regexp_replace(btrim(normalize(existing.data->>'store',NFC)), '[[:space:]]+', ' ', 'g'))=store_key)
     AND (
       SELECT jsonb_agg(jsonb_build_array(lower(btrim(x->>'description')),x->'amountCents')
         ORDER BY lower(btrim(x->>'description')),x->'amountCents')
       FROM jsonb_array_elements(existing.data->'lines') x
     ) = (
       SELECT jsonb_agg(jsonb_build_array(lower(btrim(x->>'description')),x->'amountCents')
         ORDER BY lower(btrim(x->>'description')),x->'amountCents')
       FROM jsonb_array_elements(lines) x
     )
 ) THEN RAISE EXCEPTION 'Possible duplicate purchase; explicit confirmation required' USING ERRCODE='PT409'; END IF;
 INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id) VALUES(p_household_id,pg_current_xact_id());
 INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,p_purchase);
 IF retailer IS NOT NULL THEN
   SELECT * INTO retailer_row FROM public.household_items
     WHERE household_id=p_household_id AND id=retailer AND kind='retailer' FOR UPDATE;
   IF NOT FOUND THEN
     IF p_purchase->'createRetailer' IS DISTINCT FROM 'true'::jsonb THEN
       RAISE EXCEPTION 'Unknown retailer' USING ERRCODE='22023';
     END IF;
     INSERT INTO public.household_items(household_id,id,kind,data)
       VALUES(p_household_id,retailer,'retailer',jsonb_build_object(
         'id',retailer,'name',btrim(store_name),'aliases',jsonb_build_array(store_name)));
   ELSIF NOT (retailer_row.data->'aliases' ? store_name) THEN
     IF p_purchase->'confirmRetailerAlias' IS DISTINCT FROM 'true'::jsonb THEN
       RAISE EXCEPTION 'Retailer alias confirmation required' USING ERRCODE='22023';
     END IF;
     UPDATE public.household_items SET data=jsonb_set(data,'{aliases}',data->'aliases'||jsonb_build_array(store_name))
       WHERE household_id=p_household_id AND id=retailer;
   END IF;
 END IF;
 IF coalesce(jsonb_typeof(p_purchase->'newProducts'),'array') <> 'array' THEN
   RAISE EXCEPTION 'Invalid new products' USING ERRCODE='22023';
 END IF;
 FOR new_product IN SELECT value FROM jsonb_array_elements(coalesce(p_purchase->'newProducts','[]'::jsonb)) LOOP
   SELECT value INTO first_line FROM jsonb_array_elements(lines)
     WHERE value->>'productId'=new_product->>'id' LIMIT 1;
   IF NOT FOUND OR jsonb_typeof(new_product) IS DISTINCT FROM 'object'
     OR coalesce(new_product->>'id','') !~ '^product-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR jsonb_typeof(new_product->'name') IS DISTINCT FROM 'string'
     OR nullif(btrim(new_product->>'name'),'') IS NULL
     OR coalesce(new_product->>'stockUnit','') NOT IN ('packages','cans','jars','bags','pieces','cartons')
     OR jsonb_typeof(new_product->'ean') IS DISTINCT FROM 'string'
     OR (new_product->>'ean'<>'' AND new_product->>'ean' !~ '^[0-9]+$')
     OR (new_product->>'categoryId' IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='category' AND id=new_product->>'categoryId'))
     OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='product'
       AND data->>'ean'=new_product->>'ean' AND new_product->>'ean'<>'')
   THEN RAISE EXCEPTION 'Invalid new purchase product' USING ERRCODE='22023'; END IF;
   INSERT INTO public.household_items(household_id,id,kind,data)
     VALUES(p_household_id,new_product->>'id','product',jsonb_build_object(
       'id',new_product->>'id','name',btrim(new_product->>'name'),'ean',new_product->>'ean',
       'categoryId',new_product->>'categoryId','defaultLocationId',first_line->>'locationId',
       'stockUnit',new_product->>'stockUnit','packSize',first_line->'packSize','packUnit',first_line->'packUnit'));
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
   stock_id:=public._storage_v2_purchase_stock(p_household_id,line);
   stock_ids:=stock_ids||jsonb_build_array(stock_id);
   line_no:=line_no+1;
   IF stock_id IS NOT NULL THEN
     SELECT jsonb_build_object('name',p.data->>'name',
       'unit',CASE p.data->>'stockUnit'
         WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen'
         WHEN 'jars' THEN 'Gläser' WHEN 'bags' THEN 'Beutel'
         WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
       'location',coalesce(l.data->>'customName',CASE l.data->>'type'
         WHEN 'cabinet1' THEN 'Schrank 1' WHEN 'cabinet2' THEN 'Schrank 2'
         WHEN 'refrigerator' THEN 'Kühlschrank' ELSE l.data->>'type' END))
       INTO STRICT movement_item
       FROM public.household_items p JOIN public.household_items l ON l.household_id=p.household_id
       WHERE p.household_id=p_household_id AND p.kind='product' AND p.id=line->>'productId'
         AND l.kind='location' AND l.id=line->>'locationId';
     PERFORM public._inventory_workflow_movement(p_household_id,
       'receipt:'||p_operation_id::text||':'||line_no,movement_item,'stock',
       (line->>'packageCount')::numeric,'in','Kassenbon: '||store_name);
   END IF;
 END LOOP;
 header:=jsonb_build_object('id',purchase_id,'date',p_purchase->>'date','store',p_purchase->>'store','description',coalesce(p_purchase->>'description',''),'retailerId',retailer,'currency','EUR','totalCents',total,'couponCents',coupon,'lines',lines);
 INSERT INTO public.household_items(household_id,id,kind,data) VALUES(p_household_id,purchase_id,'purchase',header);
 SET CONSTRAINTS ALL IMMEDIATE;

 -- Include all directly affected rows, including product metadata filled by
 -- the stock helper and retailer aliases. Deduplicate repeated stock lines.
 purchase_result:=jsonb_build_object('purchase',header,'stockIds',stock_ids,'records',(
   SELECT jsonb_agg(jsonb_build_object('id',i.id,'kind',i.kind) ORDER BY i.kind,i.id)
   FROM public.household_items i
   WHERE i.household_id=p_household_id AND (
     (i.kind='purchase' AND i.id=purchase_id)
     OR (i.kind='retailer' AND i.id=retailer)
     OR (i.kind='product' AND EXISTS(SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'productId'=i.id))
     OR (i.kind='stock' AND stock_ids ? i.id)
     OR (i.kind='log' AND EXISTS(
       SELECT 1 FROM jsonb_array_elements(lines) WITH ORDINALITY AS x(value,n)
       WHERE x.value->>'productId' IS NOT NULL AND i.id='receipt:'||p_operation_id::text||':'||x.n))
   )
 ));
 UPDATE public.inventory_operations SET result=purchase_result WHERE household_id=p_household_id AND operation_id=p_operation_id;
 DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
 RETURN purchase_result;
END;
$$;
REVOKE ALL ON FUNCTION public.register_normalized_purchase(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.register_normalized_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
