BEGIN;
DO $test$
DECLARE
 h uuid := 'c6e2c5b0-489e-4f70-a11e-3668f2ddcbb2';
 base jsonb := '{"id":"line","description":"Rice","productId":"test-product","locationId":"test-location","packageCount":2,"packSize":500,"packUnit":"g","amountCents":300,"onOffer":true,"referenceAmountCents":9999,"savingsCents":9999}';
 actual jsonb;
 invalid jsonb;
 rejected boolean;
BEGIN
 actual:=public._storage_v2_purchase_line(h,NULL,base);
 IF actual->'referenceAmountCents' IS DISTINCT FROM 'null'::jsonb OR actual->'savingsCents' IS DISTINCT FROM 'null'::jsonb THEN
   RAISE EXCEPTION 'Untrusted savings accepted';
 END IF;
 actual:=public._storage_v2_purchase_line(h,NULL,'{"id":"expense","description":"Snack","amountCents":150}');
 IF actual->'productId' IS DISTINCT FROM 'null'::jsonb OR actual->'amountCents' IS DISTINCT FROM '150'::jsonb THEN
   RAISE EXCEPTION 'Expense-only line invalid';
 END IF;
 FOR invalid IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
   base||'{"packageCount":0}',base||'{"packageCount":1.5}',base||'{"packSize":-1}',
   base||'{"amountCents":1.5}',base||'{"amountCents":-1}',base||'{"packUnit":"kg"}',
   base||'{"productId":null}',base||'{"onOffer":"true"}',base||'{"locationId":null}'
 )) LOOP
   rejected:=false;
   BEGIN
     PERFORM public._storage_v2_purchase_line(h,NULL,invalid);
   EXCEPTION WHEN invalid_parameter_value THEN rejected:=true;
   END;
   IF NOT rejected THEN RAISE EXCEPTION 'Invalid line accepted: %',invalid; END IF;
 END LOOP;
END $test$;
ROLLBACK;
SELECT 'PASS: normalized purchase line validation' AS result;
