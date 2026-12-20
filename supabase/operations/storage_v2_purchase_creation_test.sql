BEGIN;
-- Disposable Test database only.
ALTER TABLE public.household_items DISABLE TRIGGER domain01_guard_write;
DO $test$
DECLARE h uuid; actor uuid; p text:='product-'||gen_random_uuid(); l text:='loc-'||gen_random_uuid(); r text:='retailer-'||gen_random_uuid(); shop text:='Test shop '||gen_random_uuid(); purchase jsonb; rejected boolean:=false;
BEGIN
SELECT c.household_id,m.user_id INTO STRICT h,actor FROM public.household_storage_contracts c JOIN public.household_members m USING(household_id) WHERE c.version=1 AND NOT c.writes_paused LIMIT 1;
UPDATE public.household_storage_contracts SET version=2 WHERE household_id=h;
INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
INSERT INTO public.household_items(household_id,id,kind,data) VALUES
(h,l,'location',jsonb_build_object('id',l,'type','custom','customName','Test'));
DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
PERFORM set_config('request.jwt.claim.sub',actor::text,true);
purchase:=jsonb_build_object('id','purchase-'||gen_random_uuid(),'date','2026-12-19','store',shop,'retailerId',r,'createRetailer',true,'currency','EUR','totalCents',300,'couponCents',0,'newProducts',jsonb_build_array(jsonb_build_object('id',p,'name','Test rice','ean','','stockUnit','packages')),'lines',jsonb_build_array(jsonb_build_object('id','line','description','Rice','productId',p,'locationId',l,'packageCount',2,'packSize',500,'packUnit','g','amountCents',300,'onOffer',false)));
PERFORM public.register_normalized_purchase(h,gen_random_uuid(),purchase);
IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=p AND kind='product' AND data->>'defaultLocationId'=l) THEN RAISE EXCEPTION 'Product missing'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=r AND kind='retailer' AND data->'aliases' ? shop) THEN RAISE EXCEPTION 'Retailer missing'; END IF;
purchase:=(purchase-'newProducts'-'createRetailer')||jsonb_build_object('id','purchase-'||gen_random_uuid(),'store',upper(shop),'confirmRetailerAlias',true,'allowDuplicate',true);
PERFORM public.register_normalized_purchase(h,gen_random_uuid(),purchase);
IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=r AND data->'aliases' ? upper(shop)) THEN RAISE EXCEPTION 'Alias missing'; END IF;
BEGIN
 PERFORM public.register_normalized_purchase(h,gen_random_uuid(),purchase||jsonb_build_object('id','purchase-'||gen_random_uuid(),'retailerId','retailer-'||gen_random_uuid(),'createRetailer',true));
EXCEPTION WHEN invalid_parameter_value THEN rejected:=true;
END;
IF NOT rejected THEN RAISE EXCEPTION 'Duplicate retailer accepted'; END IF;
IF (SELECT data->>'closed' FROM public.household_items WHERE household_id=h AND kind='stock' AND data->>'productId'=p) IS DISTINCT FROM '4' THEN RAISE EXCEPTION 'Unexpected stock'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: purchase product and retailer creation' AS result;
