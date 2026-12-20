BEGIN;
-- Disposable Test database only.
ALTER TABLE public.household_items DISABLE TRIGGER domain01_guard_write;
DO $test$
DECLARE h uuid; actor uuid; r text:='retailer-'||gen_random_uuid(); shop text:='Test shop '||gen_random_uuid(); purchase jsonb; second jsonb; rejected boolean:=false;
BEGIN
SELECT c.household_id,m.user_id INTO STRICT h,actor FROM public.household_storage_contracts c JOIN public.household_members m USING(household_id) WHERE c.version=1 AND NOT c.writes_paused LIMIT 1;
UPDATE public.household_storage_contracts SET version=2 WHERE household_id=h;
PERFORM set_config('request.jwt.claim.sub',actor::text,true);
purchase:=jsonb_build_object('id','purchase-'||gen_random_uuid(),'date','2026-12-19','store',shop,'retailerId',r,'createRetailer',true,'currency','EUR','totalCents',300,'couponCents',0,'lines','[{"id":"a","description":"Snack","amountCents":100},{"id":"b","description":"Drink","amountCents":200}]'::jsonb);
PERFORM public.register_normalized_purchase(h,gen_random_uuid(),purchase);
second:=(purchase-'createRetailer')||jsonb_build_object('id','purchase-'||gen_random_uuid(),'store',shop||' branch','confirmRetailerAlias',true,'lines',jsonb_build_array(purchase->'lines'->1,purchase->'lines'->0));
BEGIN
 PERFORM public.register_normalized_purchase(h,gen_random_uuid(),second);
EXCEPTION WHEN SQLSTATE 'PT409' THEN rejected:=true;
END;
IF NOT rejected THEN RAISE EXCEPTION 'Duplicate receipt accepted'; END IF;
IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=second->>'id') THEN RAISE EXCEPTION 'Rejected receipt persisted'; END IF;
PERFORM public.register_normalized_purchase(h,gen_random_uuid(),second||'{"allowDuplicate":true}'::jsonb);
IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=second->>'id') THEN RAISE EXCEPTION 'Confirmed receipt missing'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: duplicate receipt detection and confirmation' AS result;
