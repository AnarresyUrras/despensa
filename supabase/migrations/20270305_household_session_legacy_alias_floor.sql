-- Add the established membership-session floor to shared legacy and
-- alias business routines. No strict mode, retirement or provider change.
-- The two historically patched bodies are fingerprinted from the exact
-- disposable migration catalog, not reconstructed from older source.
-- Every function is fixed in this migration, never a caller-selected
-- routine. Preserve exact prior source except a single checked gate.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  target regprocedure;
  before_hash text;
  needle text;
  guard text;
  definition text;
  previous_acl aclitem[];
  current_acl aclitem[];
  before_source text;
  after_source text;
  before_definer boolean;
  after_definer boolean;
BEGIN
 FOR target,before_hash,needle,guard IN VALUES
-- _apply_inventory_workflow: 20261215_zz_recipe_whole_package_cooking.sql + subsequent dynamic patches, actual disposable catalog SHA256
 ('public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure,
  '9aeadbf5a8269018d631f8928102f057f398148a4250a16cdba71f31abc205ec',
  $anchor$  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- adjust_inventory_quantity: 20261212_zz_freezer_portion_locations.sql + subsequent dynamic patches, actual disposable catalog SHA256
 ('public.adjust_inventory_quantity(uuid,uuid,text,text,integer)'::regprocedure,
  'd1c5c49e2b7ce1afeffbd0ba1740e21691d2ca22778bee3e94c39a3f7aa7fb6c',
  $anchor$  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor
    FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- _run_normalized_cooking: 20270206_linked_recipe_shopping.sql
 ('public._run_normalized_cooking(uuid,uuid,text,jsonb)'::regprocedure,
  'a4760bfd43b385607777b9120542fd61de9bad70d5fa15464add30bb26af80c2',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=hid AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- _rename_pantry_location: 20270104_pantry_location_rename.sql
 ('public._rename_pantry_location(uuid,uuid,jsonb,integer)'::regprocedure,
  '6a66d5bf472917bb19fffe723b77671cf33c84f649cc0d24d3b571f744b4c143',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- _add_restock_shopping_item: 20270125_normalized_restock_to_shopping.sql
 ('public._add_restock_shopping_item(uuid,uuid,jsonb,boolean)'::regprocedure,
  '78d7dccff659cb28dc4ef57fd09e53d297bca9248b50274ec376a160999d9df4',
  $anchor$  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- complete_meal_plan: 20261212_zz_freezer_portion_locations.sql
 ('public.complete_meal_plan(uuid,text)'::regprocedure,
  '07c53c73414c190d59b510722db114b74083ffeb7fd5c656a8e5f6b134da32a1',
  $anchor$  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor
    FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- apply_household_mutation: 20261212_freezer_layout_kind.sql
 ('public.apply_household_mutation(uuid,uuid,jsonb)'::regprocedure,
  '4d58e8b8b6f4bf515b0bf1b23c28743cdb7cf6a18eceac7bba482ca8881e813a',
  $anchor$  PERFORM 1
  FROM public.household_members m
  WHERE m.household_id = p_household_id
    AND m.user_id = actor
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- complete_outbox_meal_plan: 20261211_zzz_complete_outbox_meal_plan.sql
 ('public.complete_outbox_meal_plan(uuid,uuid,jsonb)'::regprocedure,
  'aed3110f5d2fc8fae414ef1b975b020b103ce4b4518489192bfe96581eb116b7',
  $anchor$  PERFORM 1
  FROM public.household_members m
  WHERE m.household_id = p_household_id
    AND m.user_id = actor
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- confirm_shopping_purchase: 20261211_confirm_shopping_purchase.sql
 ('public.confirm_shopping_purchase(uuid,uuid,jsonb)'::regprocedure,
  '6b41a6da9655272237536982e89669fa6caef9c81222a199efd0c232e27f6880',
  $anchor$  PERFORM 1
  FROM public.household_members m
  WHERE m.household_id = p_household_id
    AND m.user_id = actor
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- confirm_reviewed_shopping_purchase: 20261217_zzz_reviewed_receipt_purchase.sql
 ('public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb)'::regprocedure,
  '6193422eb792fb73e372c6ea3309d80fb978f63ed13835f87d637600c0bd4607',
  $anchor$  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- register_receipt_purchase: 20261214_zzzzzz_receipt_stock_package.sql
 ('public.register_receipt_purchase(uuid,uuid,jsonb)'::regprocedure,
  '73ce4fbca82916f61ce64b1eb02ee4e1935f8653ac3bbc79eea09149844428d8',
  $anchor$  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = hid AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- register_reviewed_receipt_purchase: 20261217_zzz_reviewed_receipt_purchase.sql
 ('public.register_reviewed_receipt_purchase(uuid,uuid,jsonb)'::regprocedure,
  'c91c52e0febe897000be5b9cafc3dcd0916e7cd2963a8636ec609e0392e59fb6',
  $anchor$  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = hid AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$),
-- save_kitchen_layout: 20270213_kitchen_storage_objects.sql
 ('public.save_kitchen_layout(uuid,uuid,jsonb)'::regprocedure,
  '623ea5601dab997a64f45a3c5af363f355a084cb31ce91f6848177e05c902f6c',
  $anchor$  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
$anchor$,
  $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
$guard$)
 LOOP
   SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT before_source,previous_acl,before_definer
   FROM pg_proc p WHERE p.oid=target;
   IF encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM before_hash THEN
     RAISE EXCEPTION 'Unexpected legacy source: %',target;
   END IF;
   definition:=pg_get_functiondef(target);
   IF length(definition)-length(replace(definition,needle,''))<>length(needle)
     OR strpos(definition,needle)=0 THEN
     RAISE EXCEPTION 'Unexpected legacy membership gate: %',target;
   END IF;
   EXECUTE replace(definition,needle,needle||guard);
   SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT after_source,current_acl,after_definer
   FROM pg_proc p WHERE p.oid=target;
   IF before_definer IS DISTINCT FROM after_definer OR current_acl IS DISTINCT FROM previous_acl
     OR after_source IS DISTINCT FROM replace(before_source,needle,needle||guard) THEN
     RAISE EXCEPTION 'Legacy floor changed unexpected source or permissions: %',target;
   END IF;
 END LOOP;
END $migration$;
COMMIT;
