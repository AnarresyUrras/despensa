BEGIN;
-- Personal notification reads and writes are pinned to an immutable membership.
-- Original RLS remains authoritative; legacy direct table access is unchanged
-- until the separate coordinated client cutoff.
CREATE FUNCTION public.membership_read_notification_preferences(p_household_id uuid,p_membership_id uuid)
RETURNS SETOF public.notification_preferences LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN QUERY SELECT n.* FROM public.notification_preferences n WHERE n.household_id=p_household_id AND n.user_id=auth.uid();
END;
$$;
REVOKE ALL ON FUNCTION public.membership_read_notification_preferences(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_read_notification_preferences(uuid,uuid) TO authenticated;

CREATE FUNCTION public.membership_read_notification_states(p_household_id uuid,p_membership_id uuid,p_after text)
RETURNS SETOF public.notification_personal_state LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN QUERY SELECT n.* FROM public.notification_personal_state n
    WHERE n.household_id=p_household_id AND n.user_id=auth.uid() AND (p_after IS NULL OR n.notification_key>p_after)
    ORDER BY n.notification_key LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.membership_read_notification_states(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_read_notification_states(uuid,uuid,text) TO authenticated;

CREATE FUNCTION public.membership_write_notification_preferences(p_household_id uuid,p_membership_id uuid,
  p_expiry_days integer,p_freezer_days integer,p_offer_days integer,p_expiry boolean,p_freezer boolean,p_low boolean,p_restock boolean,p_offer boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  INSERT INTO public.notification_preferences(household_id,user_id,expiry_days,freezer_days,offer_days,expiry,freezer,low,restock,offer)
    VALUES(p_household_id,auth.uid(),p_expiry_days,p_freezer_days,p_offer_days,p_expiry,p_freezer,p_low,p_restock,p_offer)
    ON CONFLICT(household_id,user_id) DO UPDATE SET expiry_days=excluded.expiry_days,freezer_days=excluded.freezer_days,
      offer_days=excluded.offer_days,expiry=excluded.expiry,freezer=excluded.freezer,low=excluded.low,restock=excluded.restock,offer=excluded.offer;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.membership_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean) TO authenticated;

CREATE FUNCTION public.membership_write_notification_state(p_household_id uuid,p_membership_id uuid,
  p_notification_key text,p_status text,p_changed_at timestamptz,p_snoozed_until timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  INSERT INTO public.notification_personal_state(household_id,user_id,notification_key,status,changed_at,snoozed_until)
    VALUES(p_household_id,auth.uid(),p_notification_key,p_status,p_changed_at,p_snoozed_until)
    ON CONFLICT(household_id,user_id,notification_key) DO UPDATE SET status=excluded.status,changed_at=excluded.changed_at,snoozed_until=excluded.snoozed_until;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.membership_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz) TO authenticated;
COMMIT;
