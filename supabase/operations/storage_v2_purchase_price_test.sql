-- Isolated price calculation fixtures; never run against production.
BEGIN;
DO $test$
DECLARE h uuid; other_h uuid; actual bigint;
BEGIN
 SELECT household_id INTO STRICT h FROM public.household_storage_contracts WHERE version=1 AND NOT writes_paused ORDER BY household_id LIMIT 1;
 SELECT household_id INTO STRICT other_h FROM public.household_storage_contracts WHERE household_id<>h AND version=1 AND NOT writes_paused ORDER BY household_id LIMIT 1;
 INSERT INTO public.household_items(household_id,id,kind,data)
 SELECT x.hid,x.id,'purchase',jsonb_build_object('id',x.id,'retailerId',x.retailer,'lines',jsonb_build_array(jsonb_build_object('productId','price-test-product','packUnit','g','packageCount',x.n,'packSize',500,'amountCents',x.cents,'onOffer',x.promo)))
 FROM (VALUES (h,'price-test-a','a',2,400,false),(h,'price-test-b','a',1,300,false),(h,'price-test-c','b',1,100,false),(h,'price-test-d','a',1,1,true),(h,'price-test-e','a',1,1,NULL::boolean),(other_h,'price-test-f','a',1,9999,false)) x(hid,id,retailer,n,cents,promo);
 actual:=public._storage_v2_purchase_reference(h,'price-test-product','a','g',1500);
 IF actual IS DISTINCT FROM 700 THEN RAISE EXCEPTION 'Retailer weighted reference: %',actual; END IF;
 actual:=public._storage_v2_purchase_reference(h,'price-test-product','unknown','g',1000);
 IF actual IS DISTINCT FROM 400 THEN RAISE EXCEPTION 'Global fallback: %',actual; END IF;
 IF public._storage_v2_purchase_reference(h,'price-test-product','a','ml',1000) IS NOT NULL THEN RAISE EXCEPTION 'Unit isolation failed'; END IF;
 IF public._storage_v2_purchase_reference(h,'missing-product','a','g',1000) IS NOT NULL THEN RAISE EXCEPTION 'Missing history failed'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: normalized purchase reference fixtures' AS result;
