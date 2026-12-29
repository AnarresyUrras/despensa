-- All data is fictional; run only in the empty isolated V2 database.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  peer_id uuid:=gen_random_uuid();
  outsider_id uuid:=gen_random_uuid();
  hid uuid:=gen_random_uuid();
  pid text:='product-'||gen_random_uuid();
  loc text:='loc-'||gen_random_uuid();
  stock_id text:='stock-'||gen_random_uuid();
  promo_id uuid:=gen_random_uuid();
  op uuid:=gen_random_uuid();
  today date:=(now() AT TIME ZONE 'Europe/Berlin')::date;
  promotion jsonb;
  changed jsonb;
  payload jsonb;
  receipt jsonb;
  item jsonb;
  product jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid'
    FROM unnest(ARRAY[owner_id,peer_id,outsider_id]) u;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Fictional promotion',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  product:=jsonb_build_object('id',pid,'name','Fixture rice','ean','','categoryId',NULL,
    'defaultLocationId',NULL,'stockUnit','packages','packSize',500,'packUnit','g');
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES
    (hid,pid,'product',product,NULL),
    (hid,loc,'location',jsonb_build_object('id',loc,'type','cabinet','number',1,'customName',NULL),NULL),
    (hid,stock_id,'stock',jsonb_build_object('id',stock_id,'productId',pid,'locationId',loc,
      'closed',1,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,'min',2,'expiry','','notes',''),NULL);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  promotion:=jsonb_build_object('productId',pid,'shop','Fixture market','date',today,'amountCents',100,'size',500,
    'unit','g','validFrom',today,'validUntil',today+5,'source','Fictional flyer','active',true);
  IF public.save_active_promotion(hid,promo_id,0,promotion)<>1 THEN RAISE EXCEPTION 'Promotion save failed'; END IF;
  IF public.save_active_promotion(hid,promo_id,0,promotion)<>1 THEN RAISE EXCEPTION 'Promotion retry failed'; END IF;
  IF (SELECT data FROM public.active_promotions WHERE household_id=hid AND id=promo_id) IS DISTINCT FROM promotion THEN
    RAISE EXCEPTION 'Promotion read not confirmed'; END IF;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion||jsonb_build_object('validUntil',today-1));
    RAISE EXCEPTION 'Invalid validity accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion||jsonb_build_object('source',''));
    RAISE EXCEPTION 'Empty source accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion||jsonb_build_object('validFrom','0001-01-01'));
    RAISE EXCEPTION 'Unsupported year accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  payload:=jsonb_build_object('id',promo_id,'revision',1,'packages',2);
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,op,payload);
    RAISE EXCEPTION 'Low-stock automatic need duplicated';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  UPDATE public.household_items SET data=jsonb_set(data,'{min}','0'::jsonb) WHERE household_id=hid AND id=stock_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF NOT EXISTS(SELECT 1 FROM public.active_promotions WHERE household_id=hid AND id=promo_id) THEN RAISE EXCEPTION 'Peer read denied'; END IF;
  changed:=promotion||jsonb_build_object('amountCents',90);
  IF public.save_active_promotion(hid,promo_id,1,changed)<>2 THEN RAISE EXCEPTION 'Peer save failed'; END IF;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion);
    RAISE EXCEPTION 'Stale update accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,op,payload);
    RAISE EXCEPTION 'Stale shopping promotion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  IF EXISTS(SELECT 1 FROM public.active_promotions WHERE household_id=hid) THEN RAISE EXCEPTION 'Outsider read'; END IF;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,2,promotion);
    RAISE EXCEPTION 'Outsider saved';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,op,payload||'{"revision":2}');
    RAISE EXCEPTION 'Outsider added';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  payload:=payload||'{"revision":2}';
  receipt:=public.add_promotion_to_shopping(hid,op,payload);
  SELECT data INTO STRICT item FROM public.household_items WHERE household_id=hid AND id=receipt->>'shoppingId';
  IF item IS DISTINCT FROM jsonb_build_object('id','offer-shopping:'||op,'name','Fixture rice','qty',1000,'unit','g','note','Fixture market','done',false)
    OR public.add_promotion_to_shopping(hid,op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind IN ('purchase','log'))
    OR (SELECT data->>'closed' FROM public.household_items WHERE household_id=hid AND id=stock_id)<>'1' THEN
    RAISE EXCEPTION 'Shopping proposal made incorrect mutations'; END IF;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Duplicate proposal accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF public.save_active_promotion(hid,promo_id,2,changed||'{"active":false}')<>3 THEN
    RAISE EXCEPTION 'Deactivate failed'; END IF;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,gen_random_uuid(),payload||'{"revision":3}');
    RAISE EXCEPTION 'Inactive offer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF has_function_privilege('anon','public.save_active_promotion(uuid,uuid,integer,jsonb)','EXECUTE') OR
    has_function_privilege('anon','public.add_promotion_to_shopping(uuid,uuid,jsonb)','EXECUTE') OR
    has_table_privilege('authenticated','public.active_promotions','INSERT') OR
    EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Invalid promotion ACL or leaked transaction gate'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: active promotion CAS, dates, source, RLS, shopping idempotency and rollback';
