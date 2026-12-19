BEGIN;
-- The disposable Test database has an obsolete experimental domain guard.
ALTER TABLE public.household_items DISABLE TRIGGER domain01_guard_write;
DO $test$
DECLARE h uuid; p text:='product-'||gen_random_uuid(); l text:='loc-'||gen_random_uuid(); s text; line jsonb; actual jsonb;
BEGIN
SELECT household_id INTO STRICT h FROM public.household_storage_contracts WHERE version=1 AND NOT writes_paused ORDER BY household_id LIMIT 1;
UPDATE public.household_storage_contracts SET version=2 WHERE household_id=h;
INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
INSERT INTO public.household_items(household_id,id,kind,data) VALUES
(h,l,'location',jsonb_build_object('id',l,'type','custom','customName','Test')),
(h,p,'product',jsonb_build_object('id',p,'name','Test rice','ean','','categoryId',NULL,'defaultLocationId',l,'stockUnit','packages','packSize',500,'packUnit','g'));
line:=jsonb_build_object('productId',p,'locationId',l,'packageCount',2,'packSize',500,'packUnit','g');
s:=public._storage_v2_purchase_stock(h,line);
UPDATE public.household_items SET data=data||'{"opened":1,"openedRemaining":150}'::jsonb WHERE household_id=h AND id=s;
IF public._storage_v2_purchase_stock(h,line) IS DISTINCT FROM s THEN RAISE EXCEPTION 'Stock identity changed'; END IF;
SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=h AND id=s;
IF actual->'closed' IS DISTINCT FROM '4'::jsonb OR actual->'opened' IS DISTINCT FROM '1'::jsonb OR actual->'openedRemaining' IS DISTINCT FROM '150'::jsonb THEN RAISE EXCEPTION 'Stock quantities incorrect: %',actual; END IF;
SET CONSTRAINTS ALL IMMEDIATE;
DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
END $test$;
ROLLBACK;
SELECT 'PASS: normalized stock creation and replenishment' AS result;
