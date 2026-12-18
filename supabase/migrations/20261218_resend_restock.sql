-- EMAIL-01. The existing reservation_id is also the Resend idempotency key.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.inventory_restock_email_deliveries
  DROP CONSTRAINT inventory_restock_email_deliveries_outcome_check,
  ADD COLUMN resend_id text,
  ADD CHECK (outcome IN ('reserved','sent','accepted','rejected','uncertain')),
  ADD CHECK ((outcome='accepted') = (resend_id IS NOT NULL));

CREATE FUNCTION public.finish_resend_restock(p_reservation_id uuid,p_outcome text,p_provider_id text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed integer;
BEGIN
  IF p_reservation_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('accepted','rejected','uncertain')
    OR (p_outcome='accepted') IS DISTINCT FROM (p_provider_id IS NOT NULL)
    OR p_provider_id !~ '^[a-zA-Z0-9_-]{1,128}$' THEN
    RAISE EXCEPTION 'Invalid Resend receipt' USING ERRCODE='22023';
  END IF;
  UPDATE public.inventory_restock_email_deliveries
    SET outcome=p_outcome,resend_id=p_provider_id,finished_at=clock_timestamp()
    WHERE reservation_id=p_reservation_id AND outcome='reserved';
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_resend_restock(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finish_resend_restock(uuid,text,text) TO service_role;
COMMIT;
