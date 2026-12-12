-- DOMAIN-01 #70: DISPOSABLE TEST DATABASE ONLY. Never run on production.
-- Run only after BOTH sessions reported success. All fixture IDs are explicit.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  cutover_hid constant uuid := '90c01a70-4781-4d98-a535-814230067001';
  legacy_hid constant uuid := '90c01a70-4781-4d98-a535-814230067002';
  receipt jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=cutover_hid AND domain_version=2 AND migration_txid IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=legacy_hid AND domain_version=1 AND migration_txid IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=legacy_hid AND id='rice' AND kind='stock' AND data->'closed'='4'::jsonb)
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=cutover_hid AND id='late-cat') THEN
    RAISE EXCEPTION 'Unexpected committed state after concurrent transactions';
  END IF;
  IF (SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'data',data) ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=cutover_hid)
    IS DISTINCT FROM (SELECT package->'targetRows' FROM domain01_concurrency_test.fixtures WHERE household_id=cutover_hid) THEN
    RAISE EXCEPTION 'Converted rows changed';
  END IF;
  BEGIN
    PERFORM public._apply_domain_migration(legacy_hid,(SELECT package FROM domain01_concurrency_test.fixtures WHERE household_id=legacy_hid));
    RAISE EXCEPTION 'Stale package accepted after concurrent commit';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    IF SQLERRM <> 'DOMAIN-01: source snapshot changed' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES(cutover_hid,'late-cat','cat','{"id":"late-cat","name":"Late write"}');
    RAISE EXCEPTION 'Legacy write accepted after cutover commit';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  receipt := public._apply_domain_migration(cutover_hid,(SELECT package FROM domain01_concurrency_test.fixtures WHERE household_id=cutover_hid));
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Committed migration not replayable'; END IF;
END;
$test$;
DELETE FROM public.households WHERE id IN ('90c01a70-4781-4d98-a535-814230067001','90c01a70-4781-4d98-a535-814230067002') AND name='DOMAIN01 concurrency fixture';
DROP TABLE domain01_concurrency_test.fixtures;
DROP SCHEMA domain01_concurrency_test;
COMMIT;
SELECT 'DOMAIN-01 concurrency verified; fictional fixtures removed' AS result;
