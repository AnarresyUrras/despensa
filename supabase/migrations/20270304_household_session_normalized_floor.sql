-- Add the established membership session floor to the remaining 32
-- directly implemented normalized write routes. This is not a universal
-- strict-mode cutover. Every route retains its original business body,
-- signature, OID, language, security settings and ACL; later dynamic
-- cart corrections are included in the exact reviewed source.
-- This fixed migration-time transformation aborts on any body drift.
-- No caller-supplied SQL, route dispatch, privileges, or activation.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  target regprocedure;
  before_hash text;
  after_hash text;
  needle text;
  definition text;
  previous_acl aclitem[];
  current_acl aclitem[];
  before_source text;
  after_source text;
  is_definer boolean;
  guard constant text := $guard$  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501';
  END IF;
$guard$;
BEGIN
 FOR target,before_hash,after_hash,needle IN VALUES
-- add_normalized_recipe_shortages: 20270206_linked_recipe_shopping.sql + 20270208_recipe_shopping_cart.sql
 ('public.add_normalized_recipe_shortages(uuid,uuid,jsonb)'::regprocedure,
  '38c308286a7b0bba59516c2ed5753d72f4232b4f26bdd0e601f56c1601415dd6', 'e158259d16c8b0e42aef5fb4a00ec2ba716609ab46b73bef8502adbf0ead7028',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
$anchor$),
-- add_promotion_to_shopping: 20270212_active_promotions.sql
 ('public.add_promotion_to_shopping(uuid,uuid,jsonb)'::regprocedure,
  'd9e10c8f25e35ea2f1dc173fe7bd3b1d5e091a0ec75890afc8419a317a347d44', '211c1ed295053d1e1835bfe31cf0be10b4f8fecf098396d65179921151714eb6',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=auth.uid() FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- adjust_normalized_closed_stock: 20261224_storage_v2_closed_stock_adjustment.sql
 ('public.adjust_normalized_closed_stock(uuid,uuid,jsonb)'::regprocedure,
  '1fe0773e1992b31026d1c85473abde606005f76016660659d67011cc9d1bb431', '46adfb8b9933c9cc5c4d1c7cd4a56283d72845d49a65c8f77ba2042769ac9468',
  $anchor$  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
$anchor$),
-- adjust_normalized_freezer_portion: 20270116_unified_freezer_portions.sql
 ('public.adjust_normalized_freezer_portion(uuid,uuid,jsonb)'::regprocedure,
  '0578b394fc78d5c9a850eb1d75e24e58ddb9fe4dbe5efb82f879567086047073', '156373aac26358633e0af1f0de902d40c0d3c8f3852f616243fa1ce5bf871b0e',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- assign_normalized_recipe_stock: 20270206_linked_recipe_shopping.sql
 ('public.assign_normalized_recipe_stock(uuid,uuid,jsonb)'::regprocedure,
  '6b977b250f31a660c491fd7e00b3d0b8b09d1171e98d71ee288cf7280172d840', 'd94a142def7643003a06a2345ab8836eaf1e8415ce1048767f79e760d651e85d',
  $anchor$  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- clear_normalized_freezer_batch: 20270121_clear_normalized_freezer_batch.sql
 ('public.clear_normalized_freezer_batch(uuid,uuid,jsonb)'::regprocedure,
  '02e554f360c62a1ad3c74d3420c80b3b1121033491e952e90dd5fa59723c0766', '529199e0c6cc61aa0e2e6fafa5f360d34a3e96f4604496dbac6a40518903c74b',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- clear_normalized_meal_plan_history: 20270118_normalized_meal_plan_history.sql
 ('public.clear_normalized_meal_plan_history(uuid,uuid,jsonb)'::regprocedure,
  '987cee7c9b069bc5f985ba2cc297e5b14b138d013daa83719ee09c1e21114328', 'f19371ff92dd759d0170360202debd9afbc53b00e19e5803b246eeac375f6d55',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- complete_normalized_dated_meal_plan: 20270119_normalized_due_meal_plan.sql
 ('public.complete_normalized_dated_meal_plan(uuid,uuid,jsonb)'::regprocedure,
  '6b939894bce396181497c741a0e98ea8466bce7e85532c2910b77d9538774e42', 'e93009bd93719cce96c06bc61a4100d6ddba445eec4a183d6acb2f9c5af554f0',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- confirm_normalized_recipe_purchase: 20261224_zzzzz_storage_v2_recipe_purchase_package_details.sql + 20270208_recipe_shopping_cart.sql
 ('public.confirm_normalized_recipe_purchase(uuid,uuid,jsonb)'::regprocedure,
  '3d042ce23957afe464b1396750041f1ffcd0faf58622a8a80c7cd39a7182a92f', '72f535f15e10f27f3ef1944df3e5f7c5ccd8fd111d829c9cefdd41da755bfca9',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
$anchor$),
-- correct_normalized_purchase_packages: 20270218_historical_package_correction.sql
 ('public.correct_normalized_purchase_packages(uuid,uuid,jsonb)'::regprocedure,
  'af7d2e9cf087bcf102ba4507e99de8c654ddeca097f0aa2a6d47362d26190da2', '7f1b900ffcf77868cd84222a57ecf4293c49fdf7f9bb458e09f07cfc87760584',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- create_existing_normalized_stock: 20270107_existing_normalized_stock.sql
 ('public.create_existing_normalized_stock(uuid,uuid,jsonb)'::regprocedure,
  'bde0806818d113fa3164100a767a54b89248a28ee91afce1079d7c5f1108f782', '00498267654ebb70d4403c04f699248f4a71c35f0e0291ed4ead5c8359e06863',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- create_normalized_freezer_batch: 20270226_household_membership_attachment_boundary.sql
 ('public.create_normalized_freezer_batch(uuid,uuid,jsonb)'::regprocedure,
  'f37593eabf9b50acf8e9981f28bd8427e31c99d1219578510638b379b27e4be4', '0cb4ee9f66af8973e604c2876a7cf3d3c48bbfc0e5d3308869ed185f40732776',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- create_normalized_manual_stock: 20270102_normalized_manual_stock.sql
 ('public.create_normalized_manual_stock(uuid,uuid,jsonb)'::regprocedure,
  'ad7d30f988197505c6ef3eda9cf544f498a08180daf48f9ece193a0c7ee8a5af', 'c0d948c255a4864dc5f9178a65b495699fedd1cb254b7671180b34ec5a88fab8',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- delete_normalized_stock: 20270106_normalized_stock_deletion.sql
 ('public.delete_normalized_stock(uuid,uuid,jsonb)'::regprocedure,
  '14d26b2fe57b8ee79d3eb68b06352dcd0a3fc237e9522577a1c4e6971a02aff8', '53e521c98815f76b95b512f1b139c5c46c1cfb13dbbbbfc1712c4e4109aa2be5',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- edit_normalized_freezer_ingredient: 20270129_edit_normalized_freezer_ingredient.sql
 ('public.edit_normalized_freezer_ingredient(uuid,uuid,jsonb)'::regprocedure,
  '46e3d6c4a1bbbac94046304031edf6177bf842ff28c2ffd65f9c7b924c2efddf', '26fe01b5426e43674df6d58389fdd4b10b7c0ed3dbf39c2ed3509e6fe76e7245',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- edit_normalized_stock: 20270103_normalized_stock_edit.sql
 ('public.edit_normalized_stock(uuid,uuid,jsonb)'::regprocedure,
  '71b57ffb99f03ee0271cd6928f5028163b5ece64b72a9d5bd4f197fe60d37e41', '03d431dc22f93b10ab91cd0c1ac4b169d71d3f389f39ac4882b2b18e19b86320',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- manage_normalized_pantry_location: 20270105_normalized_pantry_location_lifecycle.sql
 ('public.manage_normalized_pantry_location(uuid,uuid,jsonb)'::regprocedure,
  'bc69c794da31f7d1481524aad108af7e0be7dde1b3246ac284487b12e4b4b476', 'bce828005faa8d8722319e6558ab7d2efe70e7736488069a0b38014c341c5545',
  $anchor$  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- move_normalized_pantry_stock: 20270215_normalized_pantry_stock_transfer.sql
 ('public.move_normalized_pantry_stock(uuid,uuid,jsonb)'::regprocedure,
  '05128db72538cb12e91d8e4d630291003acb7a10605f754910c0f9fb5e5a5de4', '4bd9c482213fb083e8ecfcb9d0b3b9b4b83a297530c41d713b93e0ca318165cb',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- move_normalized_stock_to_freezer: 20270101_storage_v2_stock_freezer_placement.sql
 ('public.move_normalized_stock_to_freezer(uuid,uuid,jsonb)'::regprocedure,
  '694e8e3a314a2139561cca8752a312a8cb974bdcd38a83d95b40559455ba44ce', '1ff2861015bf76ce5d09bea0432567493217434ea356a2b75cb8470c8032e18b',
  $anchor$  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- mutate_normalized_catalog_offer: 20270217_catalog_package_correction.sql
 ('public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure,
  'e87f3efea9b9668786c4bf13e331d2853acb9861da74ce9dc8a9f24e4733705a', '0320f84269d6a5e64c2f0ed031f520ed818d21009a5a56747b04f6138a56ceb6',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- mutate_normalized_freezer_layout: 20270123_normalized_freezer_layout.sql
 ('public.mutate_normalized_freezer_layout(uuid,uuid,jsonb)'::regprocedure,
  '4db44c65bf0ef252391d062a6528441c27264c1577c7f56cc525aa2a34d00cb1', '98f4f5d6d4b3c546186d54da298cea4cf5152ea7fefef68e678a7010482be3cc',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
$anchor$),
-- mutate_normalized_recipe: 20270226_household_membership_attachment_boundary.sql
 ('public.mutate_normalized_recipe(uuid,uuid,jsonb)'::regprocedure,
  'ce0ebf9a60faad848e32f31ee22e59a1b06f05dbd3afcd4fba11a6308f49f843', 'ecf9c5e3315d16b2a4fd98dbc84598ea5c937cb97605c8de7b6a9eb3e7b2f6e3',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- mutate_normalized_restock_shopping_item: 20270130_normalized_restock_shopping_lifecycle.sql
 ('public.mutate_normalized_restock_shopping_item(uuid,uuid,jsonb)'::regprocedure,
  '3dd5b41e458b38beddfad2700a6a5ca75c0faa6ad0af7e6e6beea9363a82a006', '2fcd794ec0bd223352f99c6c362fc27e79c24110ed9aed05df8fd91a05d0e4da',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- register_normalized_purchase: 20270216_delivery_invoice_purchase.sql
 ('public.register_normalized_purchase(uuid,uuid,jsonb)'::regprocedure,
  '71aadafc4e8581d39f6cd4be81da7d96bc8f526070c7d83c36e54eae51b173e9', '305efc3e132ee9f23d8ac1990f3af9c55623832746f5290c337f1fa85abad638',
  $anchor$ PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- save_normalized_kitchen_layout: 20270213_kitchen_storage_objects.sql
 ('public.save_normalized_kitchen_layout(uuid,uuid,jsonb)'::regprocedure,
  'bdd6ec3e124ceb06ae2d86532b3084fd0678f8b490e91b9e73bc77064ea5e894', '001a20ae3a737489c353190f7268134e19fde0c1a37e88fb0366bf14d2d9c720',
  $anchor$  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
$anchor$),
-- save_normalized_kitchen_layout_with_locations: 20270214_kitchen_auto_locations.sql
 ('public.save_normalized_kitchen_layout_with_locations(uuid,uuid,jsonb)'::regprocedure,
  '9742585de9fb68ee80321f48fecd6c888e6e3aef8220d06163180fc22ec21111', '953c5c379b9f914bac3e89c8b85ba6d845e619dcb99d4395b4eb6ba449443271',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- set_normalized_cooking_slot: 20270206_linked_recipe_shopping.sql
 ('public.set_normalized_cooking_slot(uuid,uuid,jsonb)'::regprocedure,
  'ebfbdddfd36929925f198dbd5ab9b05d571c9d1036d9f5aa5147aee0b3e77b96', '3a95e78fc57d760fcc9e3400c78cc4dff547ad9501961437c0c7885d898959e5',
  $anchor$  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- set_normalized_dated_meal_plan: 20270117_normalized_dated_meal_plan.sql
 ('public.set_normalized_dated_meal_plan(uuid,uuid,jsonb)'::regprocedure,
  '9299192c46ad4f0d932333960021e3c5b353920cc313c8c7257b58de41581642', '81a418ac852cd00009efb11069da6143bf0bf61d2c581ed835cf3356e2d8ac37',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- set_normalized_shopping_recommendations: 20270205_normalized_shopping_recommendations.sql
 ('public.set_normalized_shopping_recommendations(uuid,uuid,jsonb)'::regprocedure,
  '2728fa29c0b2bf8ea3f6b03fc3dacd766bb6384df65c4155ce399e66e2accde5', 'f700e944cf3b19835a6ca126723d30672d37ea0abf5336e1fa0fbcdd36125d3b',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- set_normalized_shopping_suggestion_visibility: 20270113_normalized_shopping_suggestion_visibility.sql
 ('public.set_normalized_shopping_suggestion_visibility(uuid,uuid,jsonb)'::regprocedure,
  'd7faf8534f610effa8651aa0ff95ce8a78a529c0b2f55d2a2c8fc357627dbdda', '0c6f0e66af63ce2c526c1cdd63a4d24a25aa5996b0d75590ac0f496b0c34f732',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- transfer_normalized_freezer_portions: 20270116_unified_freezer_portions.sql
 ('public.transfer_normalized_freezer_portions(uuid,uuid,jsonb)'::regprocedure,
  '133b471a01e9aaba0ed14b2e27564e332f0162520ec11eef46dc87b8b6c5b0a3', 'da7098387ce2f5a29f689a008d6232673a982d5355adbed30838f1178e080eac',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$),
-- void_normalized_expense: 20270127_void_normalized_expense.sql
 ('public.void_normalized_expense(uuid,uuid,jsonb)'::regprocedure,
  '7aa77190abe951e4cc9266bd84b9453daafc2c7116ba7a1f1d95f00a00abb7ce', 'b0a7c2177527249a8d5e1ac855d779076299589d93218a273c977b30a1291f13',
  $anchor$  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
$anchor$)
 LOOP
   SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT before_source,previous_acl,is_definer
   FROM pg_proc p WHERE p.oid=target;
   -- #363, #373, #406, #411 and #423 can be installed before this cutoff. Only their
   -- exact reviewed catalog bodies are alternatives; all other routines
   -- and arbitrary catalog changes retain the original fail-closed check.
   IF target='public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure THEN
     IF NOT has_function_privilege('authenticated',target,'EXECUTE')
       OR has_function_privilege('anon',target,'EXECUTE')
       OR has_function_privilege('service_role',target,'EXECUTE') THEN
       RAISE EXCEPTION 'Unexpected catalog offer permissions: %',target;
     END IF;
     IF encode(sha256(convert_to(before_source,'UTF8')),'hex') =
       '44136b89ea386f6e345025f4bedf438c62b755ca724f4497ed0660ca0ed32b8d' THEN
       before_hash:='44136b89ea386f6e345025f4bedf438c62b755ca724f4497ed0660ca0ed32b8d';
       after_hash:='293e685eb1bc50e84c3f6d8886eefcf2058e5c3186579fd6f4c298cadac738a2';
     ELSIF encode(sha256(convert_to(before_source,'UTF8')),'hex') =
       '411f698b98ab24682b16336ab574f52e65078506cfc1631c62788826f0c0cc1a' THEN
       before_hash:='411f698b98ab24682b16336ab574f52e65078506cfc1631c62788826f0c0cc1a';
       after_hash:='04c9b33ec6ef0e85466c711933dcfa2ffd3174ef3c10afb4af9d2e9a1ecd8897';
     ELSIF encode(sha256(convert_to(before_source,'UTF8')),'hex') =
       'e0606ece3feba7ef83d363c69666b69de381b122d19f0f4f99a292460b6049d5' THEN
       before_hash:='e0606ece3feba7ef83d363c69666b69de381b122d19f0f4f99a292460b6049d5';
       after_hash:='c42406526f5077ccb2c605ffea08c782d3220d39d5bee3369f213d9a06942600';
     ELSIF encode(sha256(convert_to(before_source,'UTF8')),'hex') =
       '8663f3c7d2a5485ebcb522be4d96089ee1849cd8e765007d9f7d83e8ce889677' THEN
       before_hash:='8663f3c7d2a5485ebcb522be4d96089ee1849cd8e765007d9f7d83e8ce889677';
       after_hash:='5153c3b55177a2159015f1e578ae89c0fd5eb7424b6f1dcdb4f449fa73eb9e94';
     ELSIF encode(sha256(convert_to(before_source,'UTF8')),'hex') =
       '3ec933f42e659ac5ff8ba55f22f08551ffe6741af803330624a9c0c65258d8be' THEN
       before_hash:='3ec933f42e659ac5ff8ba55f22f08551ffe6741af803330624a9c0c65258d8be';
       after_hash:='440aad5ee0e188f72057e5bd3d0d1d8be0dd3bcbe13413c2d0feed9dd7a4ee03';
     END IF;
   END IF;
   IF NOT is_definer OR encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM before_hash THEN
     RAISE EXCEPTION 'Unexpected normalized source: %',target;
   END IF;
   definition:=pg_get_functiondef(target);
   IF length(definition)-length(replace(definition,needle,''))<>length(needle)
     OR strpos(definition,needle)=0 THEN
     RAISE EXCEPTION 'Unexpected membership gate: %',target;
   END IF;
   EXECUTE replace(definition,needle,needle||guard);
   SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT after_source,current_acl,is_definer
   FROM pg_proc p WHERE p.oid=target;
   IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl
     OR encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
     RAISE EXCEPTION 'Normalized session guard changed unexpected source or permissions: %',target;
   END IF;
 END LOOP;
END $migration$;
COMMIT;
