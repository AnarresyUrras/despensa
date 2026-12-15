-- Run only after the migration and regression tests pass, in an explicitly
-- authorized project. Enable Supabase Cron first (Dashboard > Integrations).
-- Run as the database owner used to install the migration, normally postgres.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
    RAISE EXCEPTION 'Enable Supabase Cron before scheduling PET-01';
  END IF;
  IF NOT has_function_privilege(current_user,'public.run_daily_inventory_consumption()','EXECUTE') THEN
    RAISE EXCEPTION 'Schedule PET-01 as the migration owner';
  END IF;
  IF current_user IN ('anon','authenticated','service_role') THEN
    RAISE EXCEPTION 'PET-01 requires a database administrator';
  END IF;
END;
$$;
-- Stable name makes rerunning the setup under the same owner idempotent.
-- Default pg_cron timezone is GMT/UTC; verify cron.timezone in the dashboard.
SELECT cron.schedule('pet-consumption-daily','15 0 * * *',
  $job$SET statement_timeout = '8min'; SELECT public.run_daily_inventory_consumption();$job$) AS job_id;
COMMIT;
SELECT jobid,jobname,schedule,active,username FROM cron.job WHERE jobname='pet-consumption-daily';
