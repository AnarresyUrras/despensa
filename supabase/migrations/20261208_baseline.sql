-- DB-01: Initial schema for a NEW, empty Supabase project only.
-- Based on the schema inspection of 2026-12-08 and the existing SQL scripts.
-- This is NOT an upgrade script for an existing database.
-- Do not run this baseline on production. No household data is included.
-- Storage bucket configuration is documented in supabase/README.md.

BEGIN;

-- Abort rather than replacing or reinitializing existing application tables.
DO $baseline_guard$
BEGIN
  IF to_regclass('public.households') IS NOT NULL
     OR to_regclass('public.household_members') IS NOT NULL
     OR to_regclass('public.household_data') IS NOT NULL
     OR to_regclass('public.household_items') IS NOT NULL THEN
    RAISE EXCEPTION 'Baseline requires an empty application schema. Do not apply to an existing installation.';
  END IF;
END;
$baseline_guard$;

-- Supabase provides the auth and storage schemas and API roles.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions, pg_catalog;


CREATE TABLE public.households (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  join_code text DEFAULT upper(substr(encode(gen_random_bytes(6), 'hex'::text), 1, 10)) NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT households_pkey PRIMARY KEY (id),
  CONSTRAINT households_join_code_key UNIQUE (join_code),
  CONSTRAINT households_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE public.household_members (
  household_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text DEFAULT 'member'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT household_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text]))),
  CONSTRAINT household_members_pkey PRIMARY KEY (household_id, user_id),
  CONSTRAINT household_members_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE,
  CONSTRAINT household_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE public.household_data (
  household_id uuid NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT household_data_pkey PRIMARY KEY (household_id),
  CONSTRAINT household_data_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE
);

CREATE TABLE public.household_items (
  household_id uuid NOT NULL,
  id text NOT NULL,
  kind text NOT NULL,
  data jsonb NOT NULL,
  client text,
  seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT household_items_pkey PRIMARY KEY (household_id, id),
  CONSTRAINT household_items_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE,
  CONSTRAINT household_items_kind_check CHECK ((kind = ANY (ARRAY['stock'::text, 'meal'::text, 'log'::text, 'catalog'::text, 'shopping'::text, 'plan'::text, 'purchase'::text, 'cook'::text, 'cat'::text])))
);

CREATE INDEX household_items_hh_kind_idx ON public.household_items USING btree (household_id, kind);

ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_items ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.create_household(household_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare hid uuid;
begin
 if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
 insert into public.households(name,created_by) values (household_name,auth.uid()) returning id into hid;
 insert into public.household_members(household_id,user_id,role) values(hid,auth.uid(),'owner');
 insert into public.household_data(household_id,data) values(hid,'{}'::jsonb);
 return hid;
end; $function$;

CREATE FUNCTION public.is_household_member(hid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ select exists(select 1 from public.household_members m where m.household_id=hid and m.user_id=auth.uid()); $function$;

CREATE FUNCTION public.join_household(invite_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare hid uuid;
begin
 if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
 select id into hid from public.households where upper(join_code)=upper(invite_code);
 if hid is null then raise exception 'Código de invitación no válido'; end if;
 insert into public.household_members(household_id,user_id,role) values(hid,auth.uid(),'member')
 on conflict do nothing;
 return hid;
end; $function$;

CREATE FUNCTION public.touch_household_items()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end $function$;

CREATE TRIGGER household_items_touch
  BEFORE UPDATE ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION public.touch_household_items();

CREATE POLICY "members can insert household data" ON public.household_data
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_household_member(household_id));

CREATE POLICY "members can read household data" ON public.household_data
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_household_member(household_id));

CREATE POLICY "members can update household data" ON public.household_data
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.is_household_member(household_id))
  WITH CHECK (public.is_household_member(household_id));

CREATE POLICY "members manage items" ON public.household_items
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM public.household_members m
  WHERE ((m.household_id = household_items.household_id) AND (m.user_id = auth.uid())))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.household_members m
  WHERE ((m.household_id = household_items.household_id) AND (m.user_id = auth.uid())))));

CREATE POLICY "members can view membership" ON public.household_members
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (((user_id = auth.uid()) OR public.is_household_member(household_id)));

CREATE POLICY "members can view own households" ON public.households
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_household_member(id));

CREATE POLICY "Household members can delete files" ON storage.objects
  AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'household-files'::text) AND (EXISTS ( SELECT 1
   FROM public.household_members hm
  WHERE (((hm.household_id)::text = (storage.foldername(objects.name))[1]) AND (hm.user_id = auth.uid()))))));

CREATE POLICY "Household members can update files" ON storage.objects
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'household-files'::text) AND (EXISTS ( SELECT 1
   FROM public.household_members hm
  WHERE (((hm.household_id)::text = (storage.foldername(objects.name))[1]) AND (hm.user_id = auth.uid()))))))
  WITH CHECK (((bucket_id = 'household-files'::text) AND (EXISTS ( SELECT 1
   FROM public.household_members hm
  WHERE (((hm.household_id)::text = (storage.foldername(objects.name))[1]) AND (hm.user_id = auth.uid()))))));

CREATE POLICY "Household members can upload files" ON storage.objects
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'household-files'::text) AND (EXISTS ( SELECT 1
   FROM public.household_members hm
  WHERE (((hm.household_id)::text = (storage.foldername(objects.name))[1]) AND (hm.user_id = auth.uid()))))));

CREATE POLICY "Household members can view files" ON storage.objects
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'household-files'::text) AND (EXISTS ( SELECT 1
   FROM public.household_members hm
  WHERE (((hm.household_id)::text = (storage.foldername(objects.name))[1]) AND (hm.user_id = auth.uid()))))));

-- Explicit least-privilege grants for new installations. Do not inherit
-- broad platform default grants. RLS continues to govern row access.
REVOKE ALL PRIVILEGES ON TABLE
  public.households, public.household_members,
  public.household_data, public.household_items
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.households, public.household_members TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.household_data TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.household_items TO authenticated;

REVOKE ALL PRIVILEGES ON FUNCTION public.create_household(text),
  public.join_household(text), public.is_household_member(uuid),
  public.touch_household_items() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_household(text),
  public.join_household(text), public.is_household_member(uuid) TO authenticated;

-- Replica identity is retained from the existing household_items.sql script.
ALTER TABLE public.household_items REPLICA IDENTITY FULL;
ALTER PUBLICATION supabase_realtime ADD TABLE public.household_data, public.household_items;

COMMIT;
