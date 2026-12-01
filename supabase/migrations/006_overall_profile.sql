create table public.overall_profiles (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  profile    text not null check (length(profile) <= 6000),
  updated_by text not null default 'user' check (updated_by in ('user', 'ai')),
  updated_at timestamptz not null default now()
);
alter table public.overall_profiles enable row level security;
create policy overall_own on public.overall_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
