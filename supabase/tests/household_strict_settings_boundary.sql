-- Only empty disposable stacks; fictional records roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); other_owner uuid:=gen_random_uuid(); other_invite text; h uuid; other uuid; mid uuid; omid uuid;
  pid text:='product-'||gen_random_uuid(); promo_id uuid:=gen_random_uuid();
  today date:=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  budget jsonb:='{"monthly":{},"mealCents":null,"basket":[],"waste":[]}'::jsonb;
  changed_budget jsonb:='{"monthly":{},"mealCents":250,"basket":[],"waste":[]}'::jsonb;
  promo jsonb; changed_promo jsonb; result jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  INSERT INTO auth.users(id,aud,role,email,email_confirmed_at) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid',now()),(other_owner,'authenticated','authenticated',other_owner||'@example.invalid',now());
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict settings');
  PERFORM set_config('request.jwt.claim.sub',other_owner::text,true);
  other:=public.create_normalized_household('Fictional unmarked settings');
  other_invite:=public.get_household_invitation(other)->>'code';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM public.join_household(other_invite);
  PERFORM public.mutate_normalized_catalog_offer(h,gen_random_uuid(),jsonb_build_object('id',pid,'expectedProduct',NULL,'expectedOffer',NULL,
    'product',jsonb_build_object('id',pid,'name','Fictional settings pears','ean','','categoryId',NULL,'defaultLocationId',NULL,'stockUnit','packages','packSize',500,'packUnit','g'),
    'offer','{"usualCents":300,"targetCents":150,"observations":[]}'::jsonb));
  promo:=jsonb_build_object('productId',pid,'shop','Fixture market','date',today,'amountCents',100,'size',500,'unit','g',
    'validFrom',today,'validUntil',today+5,'source','Fictional flyer','active',true);
  changed_promo:=promo||'{"amountCents":125}'::jsonb;
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT membership_id INTO STRICT omid FROM public.household_members WHERE household_id=other AND user_id=actor;
  SET LOCAL ROLE authenticated;
  IF (public.save_household_food_budget(h,0,budget)->>'revision')::int<>1
    OR public.save_active_promotion(h,promo_id,0,promo)<>1
    OR (public.set_restock_email_preference(h,true)->>'enabled')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Unmarked writes failed'; END IF;
  RESET ROLE;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.save_household_food_budget(h,0,budget); RAISE EXCEPTION 'Direct budget replay accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.save_active_promotion(h,promo_id,0,promo); RAISE EXCEPTION 'Direct promotion replay accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.set_restock_email_preference(h,false); RAISE EXCEPTION 'Direct preference accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.membership_save_household_food_budget(h,omid,1,changed_budget); RAISE EXCEPTION 'Wrong member accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.membership_save_active_promotion(h,NULL,promo_id,1,changed_promo); RAISE EXCEPTION 'Null member accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.set_restock_email_preference_internal_scoped(h,omid,false); RAISE EXCEPTION 'Private scoped helper accepted wrong member'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.set_restock_email_preference_internal(h,false,true); RAISE EXCEPTION 'Private writer granted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.membership_save_household_food_budget(h,mid,1,changed_budget);
  IF result->>'revision' IS DISTINCT FROM '2' OR public.membership_save_household_food_budget(h,mid,1,changed_budget) IS DISTINCT FROM result
    OR public.membership_save_active_promotion(h,mid,promo_id,1,changed_promo)<>2 OR public.membership_save_active_promotion(h,mid,promo_id,1,changed_promo)<>2
    OR (public.membership_set_restock_email_preference(h,mid,false)->>'enabled')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Scoped writes/replay failed'; END IF;
  BEGIN PERFORM public.membership_save_household_food_budget(h,mid,1,budget); RAISE EXCEPTION 'Stale budget accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN PERFORM public.membership_save_active_promotion(h,mid,promo_id,1,promo); RAISE EXCEPTION 'Stale promotion accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT settings FROM public.household_food_budget WHERE household_id=h) IS DISTINCT FROM changed_budget
    OR (SELECT data FROM public.active_promotions WHERE household_id=h AND id=promo_id) IS DISTINCT FROM changed_promo THEN RAISE EXCEPTION 'Rejected write modified state'; END IF;
  IF (public.save_household_food_budget(other,0,budget)->>'revision')::int<>1
    OR (public.set_restock_email_preference(other,true)->>'enabled')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Unmarked compatibility failed'; END IF;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN RAISE EXCEPTION 'Unexpected settings marker'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict settings generation, revision replay, legacy compatibility, private ACL and no marker' AS result;
