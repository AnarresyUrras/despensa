-- RECIPE-03: invalidate unknown remainder after whole-package cooking.
-- Single-line guarded replacement, independent of line endings.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  old_code constant text := '''{closed}'',to_jsonb(closed_count-taken_closed));';
  new_code constant text := $code$'{closed}',to_jsonb(closed_count-taken_closed));
        IF taken_open > 0 AND (stock ? 'openedRemaining' OR stock ? 'remainingEstimated') THEN
          stock := stock || jsonb_build_object('openedRemaining',NULL,'remainingEstimated',false);
        END IF;$code$;
BEGIN
  IF strpos(definition,new_code)>0 THEN RETURN; END IF;
  IF length(definition)-length(replace(definition,old_code,'')) <> length(old_code) THEN
    RAISE EXCEPTION 'Unexpected cooking workflow; inspect installed definition';
  END IF;
  EXECUTE replace(definition,old_code,new_code);
END;
$migration$;
COMMIT;
SELECT 'PASS: RECIPE-03 cooking remainder invalidation installed' AS result;
