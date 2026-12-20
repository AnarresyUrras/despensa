-- BUG-143: run only on a disposable database with a fictional Auth user.
-- A dedicated synthetic v2 household and every test write are rolled back.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $setup$
DECLARE
  actor uuid;
  household uuid := gen_random_uuid();
  location text := 'loc-' || gen_random_uuid();
  product text := 'product-' || gen_random_uuid();
  stock text := 'stock-' || gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (household,'Fictional package adjustment',
      upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES (household,actor,'owner');
  UPDATE public.household_storage_contracts
    SET version=2 WHERE household_id=household;
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES (household,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (household,location,'location',jsonb_build_object(
      'id',location,'type','cabinet','number',2,'customName',NULL)),
    (household,product,'product',jsonb_build_object(
      'id',product,'name','Fixture beans','ean','','categoryId',NULL,
      'defaultLocationId',location,'stockUnit','cans','packSize',400,'packUnit','g')),
    (household,stock,'stock',jsonb_build_object(
      'id',stock,'productId',product,'locationId',location,'closed',3,'opened',1,
      'openedRemaining',175,'min',1));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=household;
  PERFORM set_config('normalized_adjust.household',household::text,true);
  PERFORM set_config('normalized_adjust.operation',gen_random_uuid()::text,true);
  PERFORM set_config('normalized_adjust.stock',stock,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $adjust$
DECLARE
  household uuid := current_setting('normalized_adjust.household')::uuid;
  operation uuid := current_setting('normalized_adjust.operation')::uuid;
  stock text := current_setting('normalized_adjust.stock');
  request jsonb := jsonb_build_object('stockId',stock,'delta',-2);
  receipt jsonb;
  replay jsonb;
BEGIN
  receipt := public.adjust_normalized_closed_stock(household,operation,request);
  replay := public.adjust_normalized_closed_stock(household,operation,request);
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR replay IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb)
    OR receipt->'closed' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Unexpected adjustment or replay response: %, %',receipt,replay;
  END IF;
  BEGIN
    PERFORM public.adjust_normalized_closed_stock(household,gen_random_uuid(),request);
    RAISE EXCEPTION 'Expected adjustment below zero to be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$adjust$;
RESET ROLE;

DO $verify$
DECLARE
  household uuid := current_setting('normalized_adjust.household')::uuid;
  operation uuid := current_setting('normalized_adjust.operation')::uuid;
  stock text := current_setting('normalized_adjust.stock');
  state jsonb;
  movement jsonb;
BEGIN
  SELECT data INTO STRICT state FROM public.household_items
    WHERE household_id=household AND kind='stock' AND id=stock;
  SELECT data INTO STRICT movement FROM public.household_items
    WHERE household_id=household AND kind='log';
  IF state->'closed' IS DISTINCT FROM '1'::jsonb
    OR state->'opened' IS DISTINCT FROM '1'::jsonb
    OR state->'openedRemaining' IS DISTINCT FROM '175'::jsonb
    OR state->'min' IS DISTINCT FROM '1'::jsonb
    OR movement->'qty' IS DISTINCT FROM '2'::jsonb
    OR movement->>'type' IS DISTINCT FROM 'out'
    OR movement->>'name' IS DISTINCT FROM 'Fixture beans'
    OR movement->>'unit' IS DISTINCT FROM 'Dosen'
    OR movement->>'location' IS DISTINCT FROM 'Schrank 2'
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=household) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=household AND operation_id=operation)
    OR EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=household) THEN
    RAISE EXCEPTION 'Adjustment affected opened stock or did not record exactly one movement';
  END IF;
END;
$verify$;

SET LOCAL ROLE authenticated;
DO $add$
DECLARE
  household uuid := current_setting('normalized_adjust.household')::uuid;
  operation uuid := gen_random_uuid();
  stock text := current_setting('normalized_adjust.stock');
  receipt jsonb;
BEGIN
  receipt := public.adjust_normalized_closed_stock(
    household,operation,jsonb_build_object('stockId',stock,'delta',1));
  IF receipt->'closed' IS DISTINCT FROM '2'::jsonb OR NOT EXISTS (
    SELECT 1 FROM public.household_items WHERE household_id=household
      AND id='op:'||operation AND kind='log' AND data->>'type'='in' AND data->'qty'='1'::jsonb
  ) THEN
    RAISE EXCEPTION 'Adding one package did not produce the expected movement';
  END IF;
END;
$add$;
RESET ROLE;

ROLLBACK;
SELECT 'PASS: normalized closed package adjustment and replay' AS result;
