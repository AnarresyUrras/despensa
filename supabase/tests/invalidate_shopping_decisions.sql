-- BUG-01 (#10): run ONLY on the dedicated test project after both new migrations.
-- Fictional household, simulated membership, rollback at the end.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET CONSTRAINTS shopping_reconcile_decisions IMMEDIATE;

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  stock jsonb := '{"id":"s1","name":"Fictional beans","unit":"Dosen","closed":2,"opened":0,"min":4,"location":"Schrank 1"}';
  checked jsonb := '{"id":"check:auto:s1","checkedFor":"auto:s1","decisionToken":"first","name":"Fictional beans","qty":2,"unit":"Dosen","auto":true,"done":false}';
  recipe jsonb := '{"id":"m1","name":"Fictional recipe","ingredients":[{"stockId":"","name":"Onion","qty":1}],"portions":0}';
  completed_free jsonb := '{"id":"rez:onion","name":"Onion","qty":1,"auto":true,"done":true}';
  actual jsonb;
  new_check jsonb;
BEGIN
  IF has_function_privilege('authenticated','public._shopping_requirements_for_checks(uuid)','EXECUTE') OR
     has_function_privilege('anon','public._shopping_decision_valid(uuid,jsonb)','EXECUTE') OR
     has_function_privilege('service_role','public._reconcile_shopping_decisions()','EXECUTE') THEN
    RAISE EXCEPTION 'Internal shopping helpers are exposed';
  END IF;

  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (hid,'BUG01 fictional decision tests',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'s1','stock',stock),
    (hid,'s2','stock','{"id":"s2","name":"Fictional pasta","unit":"Packungen","closed":0,"opened":0,"min":0}');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'check:auto:s1','shopping',checked);

  -- 1. Unrelated stock changes preserve the check.
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','1') WHERE household_id=hid AND id='s2';
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual IS DISTINCT FROM checked THEN RAISE EXCEPTION 'Unrelated change rewrote the check'; END IF;
  RAISE NOTICE 'PASS 01: Unrelated stock change';

  -- 2. A larger requirement invalidates, and a return does not revive it.
  UPDATE public.household_items SET data=jsonb_set(stock,'{closed}','1') WHERE household_id=hid AND id='s1';
  UPDATE public.household_items SET data=stock WHERE household_id=hid AND id='s1';
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual->'invalidated' IS DISTINCT FROM 'true'::jsonb OR actual->>'decisionToken' IS DISTINCT FROM 'first' THEN
    RAISE EXCEPTION 'A stale shortage check revived'; END IF;
  RAISE NOTICE 'PASS 02: Shortage increase and reversal';

  -- 3. A stale upsert cannot overwrite its revoked decision token.
  BEGIN
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'check:auto:s1','shopping',checked)
      ON CONFLICT(household_id,id) DO UPDATE SET data=excluded.data;
    RAISE EXCEPTION 'Stale retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  new_check := jsonb_set(checked,'{decisionToken}','"fresh-unit"');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'check:auto:s1','shopping',new_check)
    ON CONFLICT(household_id,id) DO UPDATE SET data=excluded.data;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual IS DISTINCT FROM new_check THEN RAISE EXCEPTION 'Fresh check rejected or changed'; END IF;
  RAISE NOTICE 'PASS 03: Revoked retry rejected and fresh decision accepted';

  -- 4. Incompatible units invalidate even after the original unit returns.
  UPDATE public.household_items SET data=jsonb_set(stock,'{unit}','"Gläser"') WHERE household_id=hid AND id='s1';
  UPDATE public.household_items SET data=stock WHERE household_id=hid AND id='s1';
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Unit check revived'; END IF;
  RAISE NOTICE 'PASS 04: Unit change and reversal';

  -- 5. A covered requirement must not revive an earlier check.
  new_check := jsonb_set(checked,'{decisionToken}','"fresh-coverage"');
  UPDATE public.household_items SET data=new_check WHERE household_id=hid AND id='check:auto:s1';
  UPDATE public.household_items SET data=jsonb_set(stock,'{closed}','4') WHERE household_id=hid AND id='s1';
  UPDATE public.household_items SET data=stock WHERE household_id=hid AND id='s1';
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Covered check revived'; END IF;
  RAISE NOTICE 'PASS 05: Covered requirement and reversal';

  -- 6. A check for an insufficient current quantity is rejected immediately.
  BEGIN
    UPDATE public.household_items SET data=jsonb_set(jsonb_set(checked,'{qty}','1'),'{decisionToken}','"stale-qty"')
      WHERE household_id=hid AND id='check:auto:s1';
    RAISE EXCEPTION 'Insufficient check accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 06: Insufficient check rejected';

  -- 7. A legacy free-ingredient completion is not an inventory purchase.
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'m1','meal',recipe), (hid,'cook:1','cook','{"id":"cook:1","mealId":"m1","slot":1}');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'rez:onion','shopping',completed_free);
  UPDATE public.household_items SET data=jsonb_set(recipe,'{ingredients,0,qty}','3') WHERE household_id=hid AND id='m1';
  UPDATE public.household_items SET data=recipe WHERE household_id=hid AND id='m1';
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rez:onion';
  IF actual->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Legacy free completion revived'; END IF;
  RAISE NOTICE 'PASS 07: Increased legacy free requirement';

  -- 8. A new free check is invalidated when its recipe is removed.
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'check:rez:onion','shopping','{"id":"check:rez:onion","checkedFor":"rez:onion","decisionToken":"free-first","name":"Onion","qty":1,"auto":true,"done":false}');
  DELETE FROM public.household_items WHERE household_id=hid AND id='cook:1';
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'cook:1','cook','{"id":"cook:1","mealId":"m1","slot":1}');
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:rez:onion';
  IF actual->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Removed free check revived'; END IF;
  RAISE NOTICE 'PASS 08: Recipe removal and restoration';

  -- 9. Use the final state of an atomic workflow, not intermediate values.
  new_check := jsonb_set(checked,'{decisionToken}','"fresh-atomic"');
  UPDATE public.household_items SET data=new_check WHERE household_id=hid AND id='check:auto:s1';
  SET CONSTRAINTS shopping_reconcile_decisions DEFERRED;
  UPDATE public.household_items SET data=jsonb_set(stock,'{closed}','1') WHERE household_id=hid AND id='s1';
  UPDATE public.household_items SET data=stock WHERE household_id=hid AND id='s1';
  SET CONSTRAINTS shopping_reconcile_decisions IMMEDIATE;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual IS DISTINCT FROM new_check THEN RAISE EXCEPTION 'Intermediate state invalidated a valid check'; END IF;
  RAISE NOTICE 'PASS 09: Transaction final state';

  -- 10. Dismissal invalidates the check but never creates a purchase or stock change.
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'dismiss:auto:s1','shopping',jsonb_build_object('id','dismiss:auto:s1','dismissalFor','auto:s1',
      'dismissedUntil',floor(extract(epoch FROM clock_timestamp())*1000)+3600000,
      'qty',1,'name','Fictional beans','auto',true,'done',false));
  DELETE FROM public.household_items WHERE household_id=hid AND id='dismiss:auto:s1';
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='check:auto:s1';
  IF actual->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Dismissed check revived'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='s1';
  IF actual IS DISTINCT FROM stock OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind IN ('log','purchase')) THEN
    RAISE EXCEPTION 'Invalidation changed inventory or created history'; END IF;
  RAISE NOTICE 'PASS 10: Dismissal and unchanged inventory';

  -- 11. Same IDs in another household must not be invalidated.
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(other_hid,'BUG01 fictional other household',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(other_hid,'s1','stock',stock);
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(other_hid,'check:auto:s1','shopping',checked);
  UPDATE public.household_items SET data=jsonb_set(stock,'{closed}','0') WHERE household_id=hid AND id='s1';
  SELECT data INTO actual FROM public.household_items WHERE household_id=other_hid AND id='check:auto:s1';
  IF actual IS DISTINCT FROM checked THEN RAISE EXCEPTION 'Invalidation crossed household boundaries'; END IF;
  RAISE NOTICE 'PASS 11: Household isolation';

  -- 12. Recipe quantities use the explicit ID before the name fallback.
  -- Two cook slots require the same recipe; the second ingredient resolves by name.
  UPDATE public.household_items SET data=stock WHERE household_id=hid AND id='s1';
  UPDATE public.household_items SET data=jsonb_set(recipe,'{ingredients}',
    '[{"stockId":"s1","name":"Fictional pasta","qty":2},{"stockId":"","name":" fictional BEANS ","qty":1}]')
    WHERE household_id=hid AND id='m1';
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'cook:2','cook','{"id":"cook:2","mealId":"m1","slot":2}');
  IF NOT EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(hid) r
    WHERE r.requirement_id='auto:s1' AND r.quantity=8 AND r.unit_name='Dosen') OR
    EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(hid) r WHERE r.requirement_id IN ('auto:s2','rez:fictional beans')) THEN
    RAISE EXCEPTION 'Recipe and minimum requirement calculation differs from the client contract'; END IF;
  RAISE NOTICE 'PASS 12: Multiple planned recipes, ID-first and name fallback';
END
$$;
ROLLBACK;
SELECT 'BUG-01: ALL 12 DECISION INVALIDATION SQL TEST GROUPS PASSED; fixtures rolled back' AS result;
