-- DOMAIN-01 (#70): run only in a disposable TEST database.
-- Fixture expected rows were generated with prepareDomainMigration().
-- This test must not be used against a production database.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  pkg jsonb;
  bad jsonb;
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
    IF has_function_privilege(role_name,'public._validate_domain_migration_details(uuid,jsonb)','EXECUTE')
       OR has_function_privilege(role_name,'public._domain_migration_optional_date(jsonb)','EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected validation helper privilege';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS 01: private validation helpers';
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN01 fictional details',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES (hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT hid,r->>'id',r->>'kind',r->'data' FROM jsonb_array_elements(source_rows) AS t(r);
  pkg := jsonb_build_object('householdId',hid,'sourceVersion',1,'targetVersion',2,
    'sourceSnapshot',public._read_domain_migration_source(hid),'targetRows',target_rows,'mappings',mappings);
  PERFORM public._validate_domain_migration_details(hid,pkg);
  RAISE NOTICE 'PASS 02: accepts JavaScript-generated expected conversion';
  FOR variant IN 1..11 LOOP
    bad := CASE variant
      WHEN 1 THEN jsonb_set(pkg,'{targetRows,5,data,unit}','"Dosen"')
      WHEN 2 THEN jsonb_set(pkg,'{targetRows,5,data,min}','5')
      WHEN 3 THEN jsonb_set(pkg,'{targetRows,7,data,expiry}','"2099-12-01"')
      WHEN 4 THEN jsonb_set(pkg,'{targetRows,7,data,location}','"Other shelf"')
      WHEN 5 THEN jsonb_set(pkg,'{targetRows,10,data,preparedOn}','"2026-03-01"')
      WHEN 6 THEN jsonb_set(pkg,'{targetRows,10,data,frozenOn}','"2026-01-01"')
      WHEN 7 THEN jsonb_set(pkg,'{targetRows,8,data,ingredients,0,productId}','"empty-stock"')
      WHEN 8 THEN jsonb_set(pkg,'{targetRows,2,data,allocations,0,medium}','2')
      WHEN 9 THEN jsonb_set(pkg,'{targetRows,3,data,recipeId}','"empty"')
      WHEN 10 THEN jsonb_set(pkg,'{targetRows,4,data,productId}','"empty-stock"')
      WHEN 11 THEN jsonb_set(pkg,'{mappings,1,unallocatedMetadata,notes}','"Lost"')
    END;
    -- The preceding validator checks counts and identities only. Demonstrate
    -- that each tampered candidate reaches the newly added detail checks.
    PERFORM public._validate_domain_migration_package(hid,bad);
    BEGIN
      PERFORM public._validate_domain_migration_details(hid,bad);
      RAISE EXCEPTION 'Tampered details accepted: %',variant;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
    RAISE NOTICE 'PASS %: tampered details rejected',variant+2;
  END LOOP;
  IF public._read_domain_migration_source(hid) IS DISTINCT FROM pkg->'sourceSnapshot'
     OR EXISTS (SELECT 1 FROM public.household_domain_migrations WHERE household_id=hid)
     OR (SELECT domain_version FROM public.household_domain_versions WHERE household_id=hid) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Validator modified source or version';
  END IF;
  RAISE NOTICE 'PASS 14: no persistent change';
END;
$test$;
ROLLBACK;
