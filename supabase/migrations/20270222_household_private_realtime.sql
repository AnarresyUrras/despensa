-- Add private, receive-only invalidations by immutable membership instance.
-- Keep the existing Postgres Changes publication during migration/cutover.
-- This is NOT a removal or account deletion migration.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
  IF NOT coalesce((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='realtime.messages'::regclass),false) THEN
    RAISE EXCEPTION 'Realtime message RLS must already be enabled';
  END IF;
END;
$guard$;

-- Authorization is evaluated at private-channel join (and token refresh),
-- not per delivered message. An instance UUID, never a reused household/user
-- topic, makes a retired channel useless for subsequent member broadcasts.
-- The restrictive guards prevent an unrelated permissive policy from opening
-- this reserved namespace. Other channel namespaces remain unchanged.
CREATE POLICY squiroo_sync_receive ON realtime.messages
  FOR SELECT TO authenticated
  USING (extension='broadcast' AND topic=(SELECT realtime.topic()) AND EXISTS (
    SELECT 1 FROM public.household_members m
    WHERE m.user_id=(SELECT auth.uid())
      AND 'household-sync:'||m.membership_id::text=(SELECT realtime.topic())
  ));
CREATE POLICY squiroo_sync_receive_guard ON realtime.messages AS RESTRICTIVE
  FOR SELECT TO anon,authenticated
  USING ((coalesce((SELECT realtime.topic()),'') NOT LIKE 'household-sync:%'
      AND coalesce(topic,'') NOT LIKE 'household-sync:%')
    OR (extension='broadcast' AND topic=(SELECT realtime.topic()) AND EXISTS (
      SELECT 1 FROM public.household_members m
      WHERE m.user_id=(SELECT auth.uid())
        AND 'household-sync:'||m.membership_id::text=(SELECT realtime.topic())
    )));
CREATE POLICY squiroo_sync_send_guard ON realtime.messages AS RESTRICTIVE
  FOR INSERT TO anon,authenticated
  WITH CHECK (coalesce((SELECT realtime.topic()),'') NOT LIKE 'household-sync:%'
    AND coalesce(topic,'') NOT LIKE 'household-sync:%');
CREATE POLICY squiroo_sync_update_guard ON realtime.messages AS RESTRICTIVE
  FOR UPDATE TO anon,authenticated
  USING (coalesce(topic,'') NOT LIKE 'household-sync:%')
  WITH CHECK (coalesce(topic,'') NOT LIKE 'household-sync:%');
CREATE POLICY squiroo_sync_delete_guard ON realtime.messages AS RESTRICTIVE
  FOR DELETE TO anon,authenticated
  USING (coalesce(topic,'') NOT LIKE 'household-sync:%');

CREATE SCHEMA squiroo_sync;
REVOKE ALL ON SCHEMA squiroo_sync FROM PUBLIC,anon,authenticated,service_role;

-- One notification per affected household/member per statement, even when
-- an operation changes many rows. No product, row, household, actor, action
-- or revision data in the payload (Realtime may add a random message ID). Read access is always checked by the
-- application's existing authenticated storage RPC and RLS.
CREATE FUNCTION squiroo_sync.broadcast_items_invalidated()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  affected uuid[];
  instance uuid;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT array_agg(DISTINCT household_id) INTO affected FROM sync_new_rows;
  ELSIF TG_OP='DELETE' THEN
    SELECT array_agg(DISTINCT household_id) INTO affected FROM sync_old_rows;
  ELSE
    SELECT array_agg(household_id) INTO affected FROM (
      SELECT household_id FROM sync_new_rows UNION SELECT household_id FROM sync_old_rows
    ) homes;
  END IF;
  IF affected IS NULL THEN RETURN NULL; END IF;
  FOR instance IN SELECT membership_id FROM public.household_members
    WHERE household_id=ANY(affected) ORDER BY membership_id
  LOOP
    PERFORM realtime.send('{}'::jsonb,'invalidate','household-sync:'||instance::text,true);
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_sync.broadcast_items_invalidated() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER household_sync_insert AFTER INSERT ON public.household_items
  REFERENCING NEW TABLE AS sync_new_rows FOR EACH STATEMENT
  EXECUTE FUNCTION squiroo_sync.broadcast_items_invalidated();
CREATE TRIGGER household_sync_update AFTER UPDATE ON public.household_items
  REFERENCING OLD TABLE AS sync_old_rows NEW TABLE AS sync_new_rows FOR EACH STATEMENT
  EXECUTE FUNCTION squiroo_sync.broadcast_items_invalidated();
CREATE TRIGGER household_sync_delete AFTER DELETE ON public.household_items
  REFERENCING OLD TABLE AS sync_old_rows FOR EACH STATEMENT
  EXECUTE FUNCTION squiroo_sync.broadcast_items_invalidated();
COMMIT;
