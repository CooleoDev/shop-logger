-- AI suggestion requests, suggestions and per-tag taste profiles (all private per user).
alter type public.capture_source add value if not exists 'ai_suggestion';
create type public.request_status as enum ('queued', 'working', 'done', 'failed', 'cancelled');
create type public.suggestion_status as enum ('new', 'kept', 'dismissed');

create table public.suggestion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tag_ids uuid[] not null default '{}',
  template text not null default 'custom' check (length(template) <= 40),
  request_text text not null check (length(request_text) between 1 and 4000),
  max_results int not null default 8 check (max_results between 1 and 25),
  budget_max numeric(12, 2) check (budget_max >= 0),
  exclude_retailers text not null default '' check (length(exclude_retailers) <= 500),
  status public.request_status not null default 'queued',
  result_note text check (length(result_note) <= 4000),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);
create index suggestion_requests_user on public.suggestion_requests (user_id, created_at desc);

create table public.suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  request_id uuid not null references public.suggestion_requests (id) on delete cascade,
  url text not null check (length(url) <= 4000),
  url_normalized text not null check (length(url_normalized) <= 4000),
  title text check (length(title) <= 500),
  retailer text check (length(retailer) <= 200),
  price numeric(12, 2) check (price >= 0),
  currency text check (length(currency) <= 3),
  image_url text check (length(image_url) <= 4000),
  reason text check (length(reason) <= 2000),
  status public.suggestion_status not null default 'new',
  dismiss_reason text check (length(dismiss_reason) <= 500),
  kept_item_id uuid references public.items (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (request_id, url_normalized)
);
create index suggestions_user_status on public.suggestions (user_id, status);
create index suggestions_request on public.suggestions (request_id);

create table public.taste_profiles (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tag_id uuid not null references public.tags (id) on delete cascade,
  profile text not null check (length(profile) <= 4000),
  updated_by text not null default 'user' check (updated_by in ('user', 'ai')),
  updated_at timestamptz not null default now(),
  primary key (user_id, tag_id)
);
create index taste_profiles_tag on public.taste_profiles (tag_id);

alter table public.suggestion_requests enable row level security;
alter table public.suggestions enable row level security;
alter table public.taste_profiles enable row level security;

create policy requests_own on public.suggestion_requests for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy suggestions_own on public.suggestions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.suggestion_requests r where r.id = request_id and r.user_id = (select auth.uid())));
create policy taste_own on public.taste_profiles for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.tags t where t.id = tag_id and t.user_id = (select auth.uid())));
