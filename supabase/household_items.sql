-- Vorratsmanager: zeilenweise Speicherung (statt eines großen JSON)
-- Im Supabase-SQL-Editor EINMAL ausführen.

create table if not exists public.household_items (
  household_id uuid not null references public.households(id) on delete cascade,
  id           text not null,
  kind         text not null check (kind in ('stock','meal','log','catalog','shopping','plan','purchase','cook','cat')),
  data         jsonb not null,
  client       text,
  seq          bigint generated always as identity,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (household_id, id)
);

create index if not exists household_items_hh_kind_idx
  on public.household_items (household_id, kind);

alter table public.household_items enable row level security;

drop policy if exists "members manage items" on public.household_items;
create policy "members manage items" on public.household_items
  for all to authenticated
  using (exists (
    select 1 from public.household_members m
    where m.household_id = household_items.household_id
      and m.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.household_members m
    where m.household_id = household_items.household_id
      and m.user_id = auth.uid()
  ));

-- updated_at automatisch setzen
create or replace function public.touch_household_items()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists household_items_touch on public.household_items;
create trigger household_items_touch
  before update on public.household_items
  for each row execute function public.touch_household_items();

-- Realtime (Änderungen live auf beiden Geräten)
alter table public.household_items replica identity full;
alter publication supabase_realtime add table public.household_items;
