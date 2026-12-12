-- DOMAIN-01 (#70): run only in a dedicated disposable TEST database.
-- Requires all DOMAIN-01 migrations and at least one fictional Auth user.
-- Includes an injected failure after the target rows have been written.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
CREATE FUNCTION pg_temp.domain01_fail_cutover() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.household_id::text = current_setting('domain01.test_household',true)
     AND current_setting('domain01.fail_cutover',true) = 'on' THEN
    RAISE EXCEPTION 'DOMAIN-01 injected ledger failure' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER domain01_test_fail_ledger BEFORE INSERT ON public.household_domain_migrations
  FOR EACH ROW EXECUTE FUNCTION pg_temp.domain01_fail_cutover();
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  pkg jsonb;
  receipt jsonb;
  actual jsonb;
  original_seq bigint;
  role_name text;
  variant integer;
  source_rows jsonb := $fixture$[
  {
    "id": "rice",
    "kind": "stock",
    "data": {
      "id": "rice",
      "name": "Rice",
      "unit": "paquetes",
      "closed": 3,
      "opened": 1,
      "min": 2,
      "ean": "123",
      "expiry": "2099-01-03",
      "location": "Shelf",
      "notes": "Original note"
    }
  },
  {
    "id": "empty-stock",
    "kind": "stock",
    "data": {
      "id": "empty-stock",
      "name": "Beans",
      "unit": "Dosen",
      "closed": 0,
      "opened": 0,
      "expiry": "2099-02-01",
      "location": "Shelf",
      "notes": "Keep"
    }
  },
  {
    "id": "soup",
    "kind": "meal",
    "data": {
      "id": "soup",
      "name": "Soup",
      "portions": 5,
      "small": 2,
      "date": "2026-01-01",
      "location": "Freezer",
      "box": "Box A",
      "photoPath": "fictional/photo.png",
      "pdfPath": "fictional/recipe.pdf",
      "recipeText": "Cook slowly",
      "ingredients": [
        {
          "stockId": "rice",
          "name": "Rice",
          "qty": 2
        },
        {
          "stockId": "",
          "name": "Beans",
          "qty": 1
        },
        {
          "name": "Salt",
          "qty": 1
        }
      ]
    }
  },
  {
    "id": "empty",
    "kind": "meal",
    "data": {
      "id": "empty",
      "name": "Empty recipe",
      "portions": 0,
      "date": "",
      "location": "",
      "box": "B"
    }
  },
  {
    "id": "cat-a",
    "kind": "cat",
    "data": {
      "id": "cat-a",
      "name": "Shelf"
    }
  },
  {
    "id": "plan:2099-01-01",
    "kind": "plan",
    "data": {
      "id": "plan:2099-01-01",
      "date": "2099-01-01",
      "mealId": "soup",
      "portions": 2,
      "done": false
    }
  },
  {
    "id": "plan:2099-01-02",
    "kind": "plan",
    "data": {
      "id": "plan:2099-01-02",
      "date": "2099-01-02",
      "mealId": "soup",
      "portions": 3,
      "done": false
    }
  },
  {
    "id": "cook:1",
    "kind": "cook",
    "data": {
      "id": "cook:1",
      "slot": 1,
      "mealId": "soup",
      "name": "Soup",
      "instanceId": "fictional-instance"
    }
  },
  {
    "id": "manual-1",
    "kind": "shopping",
    "data": {
      "id": "manual-1",
      "name": "Rice",
      "stockId": "rice",
      "qty": 2,
      "done": false,
      "auto": false
    }
  },
  {
    "id": "check:auto:empty-stock",
    "kind": "shopping",
    "data": {
      "id": "check:auto:empty-stock",
      "checkedFor": "auto:empty-stock",
      "decisionToken": "fictional-check",
      "name": "Beans",
      "qty": 1,
      "unit": "Dosen",
      "auto": true,
      "done": false
    }
  }
]$fixture$::jsonb;
  target_rows jsonb := $fixture$[
  {
    "id": "cat-a",
    "kind": "cat",
    "data": {
      "id": "cat-a",
      "name": "Shelf"
    }
  },
  {
    "id": "plan:2099-01-01",
    "kind": "plan",
    "data": {
      "id": "plan:2099-01-01",
      "date": "2099-01-01",
      "portions": 2,
      "done": false,
      "recipeId": "soup",
      "allocations": [
        {
          "batchId": "cooked-batch:legacy:soup",
          "medium": 2,
          "small": 0
        }
      ]
    }
  },
  {
    "id": "plan:2099-01-02",
    "kind": "plan",
    "data": {
      "id": "plan:2099-01-02",
      "date": "2099-01-02",
      "portions": 3,
      "done": false,
      "recipeId": "soup",
      "allocations": [
        {
          "batchId": "cooked-batch:legacy:soup",
          "medium": 1,
          "small": 2
        }
      ]
    }
  },
  {
    "id": "cook:1",
    "kind": "cook",
    "data": {
      "id": "cook:1",
      "slot": 1,
      "name": "Soup",
      "instanceId": "fictional-instance",
      "recipeId": "soup"
    }
  },
  {
    "id": "manual-1",
    "kind": "shopping",
    "data": {
      "id": "manual-1",
      "name": "Rice",
      "qty": 2,
      "done": false,
      "auto": false,
      "productId": "rice"
    }
  },
  {
    "id": "rice",
    "kind": "product",
    "data": {
      "name": "Rice",
      "ean": "123",
      "id": "rice",
      "unit": "Packungen",
      "min": 2
    }
  },
  {
    "id": "empty-stock",
    "kind": "product",
    "data": {
      "name": "Beans",
      "id": "empty-stock",
      "unit": "Dosen",
      "min": 0
    }
  },
  {
    "id": "stock-batch:legacy:rice",
    "kind": "stock_batch",
    "data": {
      "id": "stock-batch:legacy:rice",
      "productId": "rice",
      "closed": 3,
      "opened": 1,
      "location": "Shelf",
      "expiry": "2099-01-03",
      "notes": "Original note"
    }
  },
  {
    "id": "soup",
    "kind": "recipe",
    "data": {
      "name": "Soup",
      "photoPath": "fictional/photo.png",
      "pdfPath": "fictional/recipe.pdf",
      "recipeText": "Cook slowly",
      "ingredients": [
        {
          "name": "Rice",
          "qty": 2,
          "productId": "rice"
        },
        {
          "name": "Beans",
          "qty": 1,
          "productId": "empty-stock"
        },
        {
          "name": "Salt",
          "qty": 1,
          "productId": null
        }
      ],
      "id": "soup"
    }
  },
  {
    "id": "empty",
    "kind": "recipe",
    "data": {
      "name": "Empty recipe",
      "id": "empty"
    }
  },
  {
    "id": "cooked-batch:legacy:soup",
    "kind": "cooked_batch",
    "data": {
      "id": "cooked-batch:legacy:soup",
      "recipeId": "soup",
      "medium": 3,
      "small": 2,
      "preparedOn": "2026-01-01",
      "frozenOn": null,
      "location": "Freezer",
      "box": "Box A"
    }
  },
  {
    "id": "check:auto:empty-stock",
    "kind": "shopping",
    "data": {
      "id": "check:auto:empty-stock",
      "checkedFor": "auto:empty-stock",
      "decisionToken": "fictional-check",
      "name": "Beans",
      "qty": 1,
      "unit": "Dosen",
      "auto": true,
      "done": false
    }
  }
]$fixture$::jsonb;
  mappings jsonb := $fixture$[
  {
    "legacyKind": "stock",
    "legacyId": "rice",
    "entityId": "rice",
    "batchId": "stock-batch:legacy:rice",
    "unallocatedMetadata": null
  },
  {
    "legacyKind": "stock",
    "legacyId": "empty-stock",
    "entityId": "empty-stock",
    "batchId": null,
    "unallocatedMetadata": {
      "location": "Shelf",
      "expiry": "2099-02-01",
      "notes": "Keep"
    }
  },
  {
    "legacyKind": "meal",
    "legacyId": "soup",
    "entityId": "soup",
    "batchId": "cooked-batch:legacy:soup",
    "unallocatedMetadata": null
  },
  {
    "legacyKind": "meal",
    "legacyId": "empty",
    "entityId": "empty",
    "batchId": null,
    "unallocatedMetadata": {
      "preparedOn": null,
      "frozenOn": null,
      "location": "",
      "box": "B"
    }
  }
]$fixture$::jsonb;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(role_name,'public._apply_domain_migration(uuid,jsonb)','EXECUTE')
      OR has_any_column_privilege(role_name,'public.household_domain_versions','UPDATE') THEN
      RAISE EXCEPTION 'Unexpected cutover privilege';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS 01: private cutover';
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN01 fictional cutover',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN01 fictional legacy',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES (hid,actor,'owner'),(other_hid,actor,'owner');
  INSERT INTO public.household_data(household_id,data) VALUES (hid,'{"migrated":true,"stock":[]}');
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT hid,r->>'id',r->>'kind',r->'data' FROM jsonb_array_elements(source_rows) AS t(r)
    WHERE r->>'kind' <> 'shopping';
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT hid,r->>'id',r->>'kind',r->'data' FROM jsonb_array_elements(source_rows) AS t(r)
    WHERE r->>'kind' = 'shopping';
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (other_hid,'legacy-stock','stock','{"id":"legacy-stock","name":"Beans","unit":"Dosen","closed":0,"opened":0,"min":2}');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (other_hid,'check:auto:legacy-stock','shopping','{"id":"check:auto:legacy-stock","checkedFor":"auto:legacy-stock","decisionToken":"fictional-token","name":"Beans","qty":2,"unit":"Dosen","auto":true,"done":false}');
  SELECT seq INTO STRICT original_seq FROM public.household_items WHERE household_id=hid AND id='rice';
  pkg := jsonb_build_object('householdId',hid,'sourceVersion',1,'targetVersion',2,
    'sourceSnapshot',public._read_domain_migration_source(hid),'targetRows',target_rows,'mappings',mappings);
  IF NOT public._shopping_decision_valid(hid,(SELECT data FROM public.household_items
    WHERE household_id=hid AND id='check:auto:empty-stock')) THEN
    RAISE EXCEPTION 'Fixture check must be valid in legacy model';
  END IF;
  BEGIN
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES
      (other_hid,'blocked-product','product','{"id":"blocked-product"}');
    RAISE EXCEPTION 'New domain kind accepted on v1';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 02: v1 rejects new kinds';
  BEGIN
    PERFORM public._apply_domain_migration(hid,jsonb_set(pkg,'{targetRows,7,data,expiry}','"2099-12-01"'));
    RAISE EXCEPTION 'Tampered package accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 03: tampered package rejected';
  BEGIN
    UPDATE public.household_items SET data=jsonb_set(data,'{closed}','4') WHERE household_id=hid AND id='rice';
    PERFORM public._apply_domain_migration(hid,pkg);
    RAISE EXCEPTION 'Stale package accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 04: stale package rejected';
  PERFORM set_config('domain01.test_household',hid::text,true);
  PERFORM set_config('domain01.fail_cutover','on',true);
  BEGIN
    PERFORM public._apply_domain_migration(hid,pkg);
    RAISE EXCEPTION 'Injected failure did not fire' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'DOMAIN-01 injected ledger failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('domain01.fail_cutover','off',true);
  IF public._read_domain_migration_source(hid) IS DISTINCT FROM pkg->'sourceSnapshot'
     OR EXISTS (SELECT 1 FROM public.household_domain_migrations WHERE household_id=hid)
     OR NOT EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=hid AND domain_version=1 AND migration_txid IS NULL) THEN
    RAISE EXCEPTION 'Cutover failed to roll back atomically';
  END IF;
  RAISE NOTICE 'PASS 05: rollback of written rows, marker and ledger';
  receipt := public._apply_domain_migration(hid,pkg);
  IF receipt IS DISTINCT FROM jsonb_build_object('householdId',hid,'domainVersion',2,'replayed',false)
    OR NOT EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=hid AND domain_version=2 AND migration_txid IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.household_domain_migrations AS m WHERE m.household_id=hid AND m.source_snapshot=pkg->'sourceSnapshot'
      AND m.mappings=pkg->'mappings' AND m.target_rows=pkg->'targetRows') THEN RAISE EXCEPTION 'Missing cutover receipt or version'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'data',data) ORDER BY id COLLATE "C") INTO actual
    FROM public.household_items WHERE household_id=hid;
  IF actual IS DISTINCT FROM (SELECT jsonb_agg(value ORDER BY (value->>'id') COLLATE "C") FROM jsonb_array_elements(target_rows)) THEN
    RAISE EXCEPTION 'Target rows changed';
  END IF;
  RAISE NOTICE 'PASS 06: complete target and migration receipt';
  IF (SELECT seq FROM public.household_items WHERE household_id=hid AND id='rice') IS DISTINCT FROM original_seq
    OR (SELECT to_jsonb(h) FROM public.household_data h WHERE household_id=hid) IS DISTINCT FROM pkg->'sourceSnapshot'->'archive'
    OR (SELECT domain_version FROM public.household_domain_versions WHERE household_id=other_hid) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Original row identity, archive or unrelated household changed';
  END IF;
  RAISE NOTICE 'PASS 07: sequence, archive and other household preserved';
  receipt := public._apply_domain_migration(hid,pkg);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Replay not recognized'; END IF;
  BEGIN
    PERFORM public._apply_domain_migration(hid,jsonb_set(pkg,'{targetRows,7,data,expiry}','"2099-12-01"'));
    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 08: immutable idempotent retry';
  FOR variant IN 1..4 LOOP
    BEGIN
      CASE variant
      WHEN 1 THEN INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'old-stock','stock','{"id":"old-stock"}');
      WHEN 2 THEN UPDATE public.household_items SET data=data||'{"name":"Changed"}' WHERE household_id=hid AND id='rice';
      WHEN 3 THEN DELETE FROM public.household_items WHERE household_id=hid AND id='rice';
      WHEN 4 THEN UPDATE public.household_data SET data='{}' WHERE household_id=hid;
      END CASE;
      RAISE EXCEPTION 'Write accepted after cutover: %',variant;
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
  END LOOP;
  RAISE NOTICE 'PASS 09: legacy writes fenced';
  -- Flush the actual deferred BUG-01 trigger, not a mock.
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='check:auto:empty-stock')
    IS DISTINCT FROM (SELECT value->'data' FROM jsonb_array_elements(target_rows) WHERE value->>'id'='check:auto:empty-stock') THEN
    RAISE EXCEPTION 'Legacy trigger modified migrated shopping decision';
  END IF;
  RAISE NOTICE 'PASS 10: deferred trigger preserves migrated decision';
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','2') WHERE household_id=other_hid AND id='legacy-stock';
  IF (SELECT data->'invalidated' FROM public.household_items WHERE household_id=other_hid AND id='check:auto:legacy-stock')
    IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Legacy reconciliation stopped working'; END IF;
  RAISE NOTICE 'PASS 11: legacy household reconciliation still works';
END;
$test$;
ROLLBACK;
