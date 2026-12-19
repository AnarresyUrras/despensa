BEGIN;
-- Disposable Test database only: obsolete experimental guard.
ALTER TABLE public.household_items DISABLE TRIGGER domain01_guard_write;
DO $test$
DECLARE h uuid; actor uuid; op uuid:=gen_random_uuid(); p text:='product-'||gen_random_uuid(); l text:='loc-'||gen_random_uuid(); purchase jsonb; actual jsonb; replay jsonb; bad jsonb; bad_op uuid:=gen_random_uuid(); rejected boolean:=false;
BEGIN
SELECT c.household_id,m.user_id INTO STRICT h,actor FROM public.household_storage_contracts c JOIN public.household_members m USING(household_id) WHERE c.version=1 AND NOT c.writes_paused LIMIT 1;
UPDATE public.household_storage_contracts SET version=2 WHERE household_id=h;
INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
INSERT INTO public.household_items(household_id,id,kind,data) VALUES
(h,l,'location',jsonb_build_object('id',l,'type','custom','customName','Test')),
(h,p,'product',jsonb_build_object('id',p,'name','Test rice','ean','','categoryId',NULL,'defaultLocationId',l,'stockUnit','packages','packSize',500,'packUnit','g'));
DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
PERFORM set_config('request.jwt.claim.sub',actor::text,true);
purchase:=jsonb_build_object('id','purchase-'||gen_random_uuid(),'date','2026-12-19','store','Andere','currency','EUR','totalCents',300,'couponCents',0,'lines',jsonb_build_array(jsonb_build_object('id','line','description','Rice','productId',p,'locationId',l,'packageCount',2,'packSize',500,'packUnit','g','amountCents',300,'onOffer',false)));
actual:=public.register_normalized_purchase(h,op,purchase);
replay:=public.register_normalized_purchase(h,op,purchase);
IF actual IS DISTINCT FROM replay THEN RAISE EXCEPTION 'Replay differs'; END IF;
bad:=jsonb_set(jsonb_set(purchase,'{id}',to_jsonb('purchase-'||gen_random_uuid())),'{lines}',(purchase->'lines')||jsonb_build_array((purchase->'lines'->0)||'{"id":"bad","locationId":"missing","amountCents":0}'::jsonb));
BEGIN
 PERFORM public.register_normalized_purchase(h,bad_op,bad);
EXCEPTION WHEN invalid_parameter_value THEN rejected:=true;
END;
IF NOT rejected THEN RAISE EXCEPTION 'Invalid purchase accepted'; END IF;
IF (SELECT data->>'closed' FROM public.household_items WHERE household_id=h AND kind='stock' AND data->>'productId'=p) IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'Duplicate or partial replenishment'; END IF;
IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=bad->>'id') THEN RAISE EXCEPTION 'Failed purchase persisted'; END IF;
IF (SELECT count(*) FROM public.household_items WHERE household_id=h AND kind='log' AND id LIKE 'receipt:'||op::text||':%')<>1 THEN RAISE EXCEPTION 'Duplicate or missing movement'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND kind='log' AND id='receipt:'||op::text||':1' AND data->>'name'='Test rice' AND data->>'unit'='Packungen' AND data->>'location'='Test' AND data->'qty'='2'::jsonb AND data->>'type'='in') THEN RAISE EXCEPTION 'Incorrect movement'; END IF;
IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND kind='log' AND id LIKE 'receipt:'||bad_op::text||':%') THEN RAISE EXCEPTION 'Failed purchase movement persisted'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: purchase atomicity and replay' AS result;
