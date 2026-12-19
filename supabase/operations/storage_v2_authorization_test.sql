-- Disposable Test database only. Install the branch migrations first.
-- No persistent changes: all fixture mutations are rolled back.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $test$
DECLARE
  h uuid;
  sid text;
  blocked boolean;
BEGIN
  SELECT r.household_id,r.stock_id INTO STRICT h,sid
  FROM public.inventory_consumption_rules r
  JOIN public.household_storage_contracts c USING (household_id)
  WHERE c.version=1 AND NOT c.writes_paused AND r.enabled
  ORDER BY r.household_id,r.stock_id LIMIT 1;
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=h;
  blocked := false;
  BEGIN
    UPDATE public.inventory_consumption_rules SET updated_at=updated_at
      WHERE household_id=h AND stock_id=sid;
  EXCEPTION WHEN SQLSTATE 'PT426' THEN blocked := true;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'Unmarked v2 rule write accepted'; END IF;
  INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
  UPDATE public.inventory_consumption_rules SET updated_at=updated_at
    WHERE household_id=h AND stock_id=sid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Authorized rule write missed fixture'; END IF;
  UPDATE public.household_storage_contracts SET writes_paused=true WHERE household_id=h;
  blocked := false;
  BEGIN
    UPDATE public.inventory_consumption_rules SET updated_at=updated_at
      WHERE household_id=h AND stock_id=sid;
  EXCEPTION WHEN SQLSTATE 'PT426' OR SQLSTATE 'PT423' THEN blocked := true;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'Paused rule write accepted'; END IF;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 rule write trigger authorization' AS result;
