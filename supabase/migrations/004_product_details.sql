alter table public.items
  add column description text check (length(description) <= 5000),
  add column specs jsonb not null default '{}'::jsonb check (pg_column_size(specs) <= 20000),
  add column page_text text check (length(page_text) <= 25000),
  add column details_at timestamptz;
