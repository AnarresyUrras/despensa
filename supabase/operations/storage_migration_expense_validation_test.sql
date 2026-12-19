-- Run after installing migration validators in a test transaction.
DO $test$
DECLARE
 h uuid := '00000000-0000-4000-8000-000000000001';
 rid text := 'retailer-00000000-0000-4000-8000-000000000002';
 s jsonb;
 t jsonb;
 bad jsonb;
 rejected boolean;
BEGIN
 s := jsonb_build_array(jsonb_build_object('household_id',h,'id','expense','kind','purchase','data',jsonb_build_object('id','expense','date','2026-12-01','shop','Rewe','name','Groceries','qty',1,'usual',0,'saving',0,'price',63.52)));
 t := jsonb_build_array(jsonb_build_object('household_id',h,'id','expense','kind','purchase','data',jsonb_build_object('id','expense','date','2026-12-01','store','Rewe','description','Groceries','currency','EUR','totalCents',6352,'lines','[]'::jsonb,'retailerId',rid)),jsonb_build_object('household_id',h,'id',rid,'kind','retailer','data',jsonb_build_object('id',rid,'name','Rewe','aliases',jsonb_build_array('Rewe'))));
 PERFORM public._validate_storage_migration_contents(h,s,t);
 FOR bad IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
 jsonb_set(t,'{0,data,totalCents}','6353'),
 jsonb_set(t,'{0,data,date}','"2026-12-02"'),
 jsonb_set(t,'{0,data,retailerId}','null'),
 jsonb_set(t,'{1,data,aliases}','["Lidl"]'),
 jsonb_set(t,'{1,household_id}','"00000000-0000-4000-8000-000000000003"'),
 t - 0,
 jsonb_set(t,'{0,data,lines}','[{}]'),
 jsonb_set(t,'{0,data,currency}','"USD"')
 )) LOOP
 rejected := false;
 BEGIN
 PERFORM public._validate_storage_migration_contents(h,s,bad);
 EXCEPTION WHEN raise_exception THEN rejected := true;
 END;
 IF NOT rejected THEN RAISE EXCEPTION 'Invalid fixture accepted'; END IF;
 END LOOP;
END;
$test$;
SELECT 'PASS: one valid and eight invalid expense fixtures' AS result;
