-- Only for disposable native PostgreSQL, NOT a Supabase project.
-- Host/name/empty-schema checks supplement the runbook's fresh cluster guard.
DO $guard$
BEGIN
  IF current_database() <> 'squiroo_backup_fictional_source'
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR to_regnamespace('auth') IS NOT NULL
     OR to_regnamespace('storage') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public') THEN
    RAISE EXCEPTION 'This fixture requires a new loopback-only fictional database';
  END IF;
END;
$guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA extensions;
CREATE PUBLICATION supabase_realtime;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text NOT NULL);
CREATE TABLE auth.identities (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id)
);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE
AS $$ SELECT (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/'))-1] $$;
CREATE TABLE storage.buckets (id text PRIMARY KEY, public boolean NOT NULL);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY, bucket_id text NOT NULL REFERENCES storage.buckets(id), name text NOT NULL,
  metadata jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(bucket_id,name)
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public, auth, storage TO authenticated;
GRANT SELECT ON storage.objects TO authenticated;
-- Real Squiroo historical baseline, installed only on this fictional schema.
\ir ../supabase/migrations/20261208_baseline.sql
INSERT INTO auth.users VALUES
  ('00000000-0000-0000-0000-000000000001','fictional-owner@example.invalid'),
  ('00000000-0000-0000-0000-000000000002','fictional-outsider@example.invalid');
INSERT INTO auth.identities VALUES
  ('00000000-0000-0000-1000-000000000001','00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-1000-000000000002','00000000-0000-0000-0000-000000000002');
INSERT INTO public.households(id,name,join_code,created_by) VALUES
  ('00000000-0000-0000-2000-000000000001','Fictional home','TEST000001','00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-2000-000000000002','Fictional unrelated home','TEST000002','00000000-0000-0000-0000-000000000002');
INSERT INTO public.household_members(household_id,user_id,role) VALUES
  ('00000000-0000-0000-2000-000000000001','00000000-0000-0000-0000-000000000001','owner'),
  ('00000000-0000-0000-2000-000000000002','00000000-0000-0000-0000-000000000002','owner');
INSERT INTO public.household_data(household_id,data) VALUES
  ('00000000-0000-0000-2000-000000000001','{}'),
  ('00000000-0000-0000-2000-000000000002','{}');
INSERT INTO public.household_items(household_id,id,kind,data) VALUES
  ('00000000-0000-0000-2000-000000000001','fictional-recipe','meal',
   '{"name":"Fictional recipe","pdfPath":"00000000-0000-0000-2000-000000000001/recipes/document.pdf"}'),
  ('00000000-0000-0000-2000-000000000002','fictional-other','meal','{"name":"Fictional other"}');
-- Stand-in metadata only, not the managed Storage API. Corresponding local
-- blob bytes are created separately by the rehearsal, never inserted into SQL.
INSERT INTO storage.buckets VALUES ('household-files',false);
INSERT INTO storage.objects(id,bucket_id,name,metadata) VALUES
  ('00000000-0000-0000-3000-000000000001','household-files',
   '00000000-0000-0000-2000-000000000001/recipes/document.pdf','{"size":13}');
