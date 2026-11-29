-- Shop Logger: initial schema (spec "Data model").
-- Every row belongs to one user; row-level security limits each user to their own rows.

create type public.item_status as enum ('candidate', 'wishlist', 'purchased', 'rejected');
create type public.capture_source as enum ('extension', 'android_share', 'ios_shortcut', 'manual', 'import');

create table public.items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  url            text not null check (length(url) <= 4000),
  url_normalized text not null check (length(url_normalized) <= 4000),
  title          text check (length(title) <= 500),
  retailer       text check (length(retailer) <= 200),
  image_url      text check (length(image_url) <= 4000),
  image_path     text,
  snapshot_path  text,
  price_at_save  numeric(12, 2) check (price_at_save >= 0),
  currency       text check (length(currency) <= 3),
  status         public.item_status not null default 'candidate',
  notes          text not null default '' check (length(notes) <= 20000),
  capture_source public.capture_source not null default 'manual',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (user_id, url_normalized)
);
create index items_user_created on public.items (user_id, created_at desc);

create table public.tags (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name         text not null check (length(btrim(name)) between 1 and 60),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create unique index tags_user_name on public.tags (user_id, lower(btrim(name)));

create table public.item_tags (
  item_id uuid not null references public.items (id) on delete cascade,
  tag_id  uuid not null references public.tags (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  primary key (item_id, tag_id)
);
create index item_tags_tag on public.item_tags (tag_id);
create index item_tags_user on public.item_tags (user_id);

-- updated_at maintenance
create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

-- Row-level security
alter table public.items enable row level security;
alter table public.tags enable row level security;
alter table public.item_tags enable row level security;

create policy items_own on public.items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy tags_own on public.tags for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy item_tags_own on public.item_tags for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.items i where i.id = item_id and i.user_id = (select auth.uid()))
    and exists (select 1 from public.tags t where t.id = tag_id and t.user_id = (select auth.uid()))
  );

-- Merge tag "src" into tag "dst" (spec T3): items keep dst, src is deleted, no duplicates.
create function public.merge_tags(src uuid, dst uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if src = dst then
    return;
  end if;
  if not exists (select 1 from public.tags where id = src and user_id = auth.uid())
     or not exists (select 1 from public.tags where id = dst and user_id = auth.uid()) then
    raise exception 'tag not found';
  end if;
  insert into public.item_tags (item_id, tag_id, user_id)
    select item_id, dst, user_id from public.item_tags where tag_id = src
    on conflict do nothing;
  delete from public.tags where id = src;
end $$;
revoke execute on function public.merge_tags(uuid, uuid) from public, anon;
grant execute on function public.merge_tags(uuid, uuid) to authenticated;

-- Total bytes of this user's stored images and snapshots (Settings page usage meter).
create function public.storage_usage() returns bigint
language sql stable security invoker set search_path = '' as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint
  from storage.objects
  where bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text;
$$;
revoke execute on function public.storage_usage() from public, anon;
grant execute on function public.storage_usage() to authenticated;

-- Keep-alive target for the daily GitHub Actions ping (free projects pause after a week idle).
create function public.ping() returns timestamptz
language sql stable set search_path = '' as $$ select now(); $$;
grant execute on function public.ping() to anon, authenticated;

-- Private storage bucket: media/<user id>/images/... and media/<user id>/snapshots/...
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
on conflict (id) do nothing;

create policy media_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_update on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
