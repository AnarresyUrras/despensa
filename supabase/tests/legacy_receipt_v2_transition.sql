-- Disposable PostgreSQL/Supabase test only: all rows and contract updates roll back.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $test$
DECLARE
  h uuid := gen_random_uuid();
  actor uuid;
  rid text := 'retailer-'||gen_random_uuid();
  purchase_id text := gen_random_uuid()::text;
  source jsonb;
  target jsonb;
  archived jsonb;
  marker jsonb;
  op uuid := gen_random_uuid();
  incoming jsonb;
  previous_op uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(h,'Fictional v1 receipt',upper(substr(replace(h::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(h,actor,'owner');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM public.register_reviewed_receipt_purchase(h,previous_op,
    '{"retailer":"Old shop","date":"2026-12-19","totalCents":695,"items":[
      {"description":"Beans","sourceDescription":"BEANS","kind":"product","amountCents":750,"destination":"expense"},
      {"description":"Coupon","sourceDescription":"COUPON","kind":"discount","amountCents":-55,"destination":"expense"}]}');
  source := public._storage_migration_source(h);
  archived := source->'rows'->0;
  marker := archived->'data'->'receiptFingerprint';
  IF jsonb_typeof(marker) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Missing v1 receipt identifier'; END IF;
  target := jsonb_build_array(
    archived || jsonb_build_object('data',jsonb_build_object('id',archived->>'id','date','2026-12-19',
      'store','Old shop','description','Kassenbon','currency','EUR','totalCents',695,'lines','[]'::jsonb,
      'retailerId',rid,'receiptFingerprint',marker)),
    jsonb_build_object('household_id',h,'id',rid,'kind','retailer','data',
      jsonb_build_object('id',rid,'name','Old shop','aliases','["Old shop"]'::jsonb)));
  BEGIN
    PERFORM public._validate_storage_migration_contents(h,source->'rows',target #- '{0,data,receiptFingerprint}');
    RAISE EXCEPTION 'Lost receipt identifier accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid historical expense conversion' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public._validate_storage_migration_contents(h,source->'rows',jsonb_set(target,'{0,data,receiptFingerprint}','"changed"'));
    RAISE EXCEPTION 'Changed receipt identifier accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid historical expense conversion' THEN RAISE; END IF;
  END;
  UPDATE public.household_storage_contracts SET writes_paused=true WHERE household_id=h;
  -- Exercise the real abort path before enabling any v2 writes. The
  -- outer maintenance pause is still present while the inner test rolls back.
  BEGIN
    PERFORM public._stage_storage_migration(h,source,target,'{}','{}');
    RAISE EXCEPTION 'Staging returned instead of aborting' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Migration staging completed; intentional rollback pending v2 cutover' THEN RAISE; END IF;
  END;
  IF public._storage_migration_source(h) IS DISTINCT FROM source
    OR NOT EXISTS (SELECT 1 FROM public.household_storage_contracts
      WHERE household_id=h AND version=1 AND writes_paused)
    OR EXISTS (SELECT 1 FROM public.household_storage_migration_journal WHERE household_id=h)
    OR EXISTS (SELECT 1 FROM public.household_storage_migration_transactions WHERE household_id=h)
    OR (SELECT result->'receiptFingerprint' FROM public.inventory_operations
      WHERE household_id=h AND operation_id=previous_op) IS DISTINCT FROM marker THEN
    RAISE EXCEPTION 'Aborted staging left changes to rows, receipts or contract';
  END IF;
  PERFORM public._apply_storage_migration_paused(h,source,target,'{}','{}');
  -- Fixture-only activation, inside the rollback transaction.
  UPDATE public.household_storage_contracts SET writes_paused=false WHERE household_id=h AND version=2;
  IF (SELECT data->'receiptFingerprint' FROM public.household_items WHERE household_id=h AND id=archived->>'id') IS DISTINCT FROM marker
     OR (SELECT result->'receiptFingerprint' FROM public.inventory_operations WHERE household_id=h AND operation_id=previous_op) IS DISTINCT FROM marker THEN
    RAISE EXCEPTION 'Receipt identifier changed during migration';
  END IF;
  incoming := jsonb_build_object('id',purchase_id,'date','2026-12-19','store','Old shop','retailerId',rid,
    'currency','EUR','totalCents',695,'couponCents',55,
    'lines','[{"id":"line","description":"Beans (reviewed)","amountCents":750}]'::jsonb);
  PERFORM set_config('legacy_receipt_test.h',h::text,true);
  PERFORM set_config('legacy_receipt_test.op',op::text,true);
  PERFORM set_config('legacy_receipt_test.purchase',incoming::text,true);
END;
$test$;

SET LOCAL ROLE authenticated;
DO $purchase$
DECLARE
  h uuid := current_setting('legacy_receipt_test.h')::uuid;
  op uuid := current_setting('legacy_receipt_test.op')::uuid;
  incoming jsonb := current_setting('legacy_receipt_test.purchase')::jsonb;
  result jsonb;
BEGIN
  BEGIN
    PERFORM public.register_normalized_purchase(h,op,incoming);
    RAISE EXCEPTION 'Historical duplicate saved without confirmation' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=h AND kind='purchase') <> 1 THEN
    RAISE EXCEPTION 'Rejected duplicate persisted';
  END IF;
  incoming := incoming||'{"allowDuplicate":true}'::jsonb;
  result := public.register_normalized_purchase(h,op,incoming);
  IF result IS DISTINCT FROM public.register_normalized_purchase(h,op,incoming)
    OR (SELECT count(*) FROM public.household_items WHERE household_id=h AND kind='purchase') <> 2 THEN
    RAISE EXCEPTION 'Confirmed separate receipt or replay failed';
  END IF;
  -- Same retailer and total, but a different day does not require confirmation.
  PERFORM public.register_normalized_purchase(h,gen_random_uuid(),
    (incoming-'allowDuplicate')||jsonb_build_object('id',gen_random_uuid()::text,'date','2026-12-20'));
END;
$purchase$;
RESET ROLE;

ROLLBACK;
SELECT 'PASS: historical receipt staging abort, v2 confirmation and idempotent retry' AS result;
