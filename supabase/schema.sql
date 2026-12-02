-- Vorratsmanager: esquema inicial Supabase
-- Ejecutar completo en Supabase > SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  join_code text not null unique default upper(substr(encode(gen_random_bytes(6),'hex'),1,10)),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  created_at timestamptz not null default now(),
  primary key (household_id,user_id)
);
create table if not exists public.household_data (
  household_id uuid primary key references public.households(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_data enable row level security;

create or replace function public.is_household_member(hid uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.household_members m where m.household_id=hid and m.user_id=auth.uid()); $$;

create policy "members can view own households" on public.households
for select to authenticated using (public.is_household_member(id));
create policy "members can view membership" on public.household_members
for select to authenticated using (user_id=auth.uid() or public.is_household_member(household_id));
create policy "members can read household data" on public.household_data
for select to authenticated using (public.is_household_member(household_id));
create policy "members can insert household data" on public.household_data
for insert to authenticated with check (public.is_household_member(household_id));
create policy "members can update household data" on public.household_data
for update to authenticated using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));

create or replace function public.create_household(household_name text)
returns uuid language plpgsql security definer set search_path=public
as $$
declare hid uuid;
begin
 if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
 insert into public.households(name,created_by) values (household_name,auth.uid()) returning id into hid;
 insert into public.household_members(household_id,user_id,role) values(hid,auth.uid(),'owner');
 insert into public.household_data(household_id,data) values(hid,'{}'::jsonb);
 return hid;
end; $$;

create or replace function public.join_household(invite_code text)
returns uuid language plpgsql security definer set search_path=public
as $$
declare hid uuid;
begin
 if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
 select id into hid from public.households where upper(join_code)=upper(invite_code);
 if hid is null then raise exception 'Código de invitación no válido'; end if;
 insert into public.household_members(household_id,user_id,role) values(hid,auth.uid(),'member')
 on conflict do nothing;
 return hid;
end; $$;

grant execute on function public.create_household(text) to authenticated;
grant execute on function public.join_household(text) to authenticated;
grant execute on function public.is_household_member(uuid) to authenticated;

-- Habilitar Realtime para la tabla de estado compartido:
alter publication supabase_realtime add table public.household_data;
