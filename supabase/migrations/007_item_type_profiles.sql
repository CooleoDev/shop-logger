-- Taste profiles per ITEM TYPE (sconces, rugs, faucets...), grouped by what the items are, not by tag.
-- Tags like "my house" or "Colby Cabins" are context and get no profile. Replaces per-tag taste_profiles.
create table public.item_type_profiles (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_type  text not null check (length(item_type) between 1 and 80),
  type_key   text generated always as (lower(btrim(item_type))) stored,
  item_count int not null default 0 check (item_count >= 0),
  profile    text not null check (length(profile) <= 4000),
  updated_by text not null default 'user' check (updated_by in ('user', 'ai')),
  updated_at timestamptz not null default now(),
  primary key (user_id, type_key)
);
alter table public.item_type_profiles enable row level security;
create policy item_type_own on public.item_type_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- carry over existing per-tag profiles (they were all item types)
insert into public.item_type_profiles (user_id, item_type, profile, updated_by, updated_at, item_count)
select p.user_id, t.name, p.profile, p.updated_by, p.updated_at,
       (select count(*) from public.item_tags it where it.tag_id = p.tag_id)
from public.taste_profiles p join public.tags t on t.id = p.tag_id
on conflict do nothing;
-- the old taste_profiles table is no longer used; left in place (nothing reads it).
