BEGIN;

DO $test$
DECLARE
  fixture jsonb;
  valid_count integer := 0;
  invalid_count integer := 0;
BEGIN
  FOR fixture IN
    SELECT value FROM jsonb_array_elements('[
      {"closed":2,"opened":1},
      {"closed":2,"opened":1,"packSize":null,"packUnit":null},
      {"closed":2,"opened":0,"packSize":500,"packUnit":"g"},
      {"closed":2,"opened":1,"packSize":500,"packUnit":"g","openedRemaining":165,"remainingEstimated":true},
      {"closed":0,"opened":1,"packSize":400,"packUnit":"ml","openedRemaining":0,"remainingEstimated":true},
      {"closed":0,"opened":2,"packSize":500,"packUnit":"g","openedRemaining":750},
      {"closed":1,"opened":1,"packSize":6,"packUnit":"Stk","openedRemaining":3},
      {"closed":1,"opened":1,"packSize":500,"packUnit":"g","openedRemaining":null,"remainingEstimated":false}
    ]'::jsonb)
  LOOP
    PERFORM public._validate_stock_package_metadata(fixture);
    valid_count := valid_count + 1;
  END LOOP;

  FOR fixture IN
    SELECT value FROM jsonb_array_elements('[
      {"closed":1,"opened":0,"packSize":0,"packUnit":"g"},
      {"closed":1,"opened":0,"packSize":-500,"packUnit":"g"},
      {"closed":1,"opened":0,"packSize":"500","packUnit":"g"},
      {"closed":1,"opened":0,"packSize":500},
      {"closed":1,"opened":0,"packUnit":"g"},
      {"closed":1,"opened":0,"packSize":500,"packUnit":"kg"},
      {"closed":1,"opened":0,"packSize":1.5,"packUnit":"Stk"},
      {"closed":1,"opened":1,"openedRemaining":100},
      {"closed":1,"opened":1,"packSize":500,"packUnit":"g","openedRemaining":501},
      {"closed":1,"opened":1,"packSize":500,"packUnit":"g","openedRemaining":-1},
      {"closed":1,"opened":0,"packSize":500,"packUnit":"g","openedRemaining":100},
      {"closed":1,"opened":1,"packSize":6,"packUnit":"Stk","openedRemaining":1.5},
      {"closed":1,"opened":1,"packSize":500,"packUnit":"g","remainingEstimated":"true"},
      {"closed":1,"opened":1,"packSize":500,"packUnit":"g","remainingEstimated":true},
      {"closed":1,"opened":1.5,"packSize":500,"packUnit":"g"}
    ]'::jsonb)
  LOOP
    BEGIN
      PERFORM public._validate_stock_package_metadata(fixture);

      RAISE EXCEPTION
        'Invalid fixture was accepted: %', fixture;
    EXCEPTION
      WHEN SQLSTATE '22023' THEN
        invalid_count := invalid_count + 1;
    END;
  END LOOP;

  IF valid_count <> 8 OR invalid_count <> 15 THEN
    RAISE EXCEPTION 'Unexpected validation counts';
  END IF;

  RAISE NOTICE
    'PASS: RECIPE-03 package metadata (% valid, % rejected)',
    valid_count, invalid_count;
END;
$test$;

ROLLBACK;
