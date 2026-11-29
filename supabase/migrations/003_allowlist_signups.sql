-- Multi-user: only approved email addresses may create accounts (replaces 002 single-user lock).
drop trigger if exists single_user_lock on auth.users;
drop function if exists public.single_user_lock();

create table public.allowed_emails (
  email text primary key check (email = lower(btrim(email))),
  added_at timestamptz not null default now()
);
alter table public.allowed_emails enable row level security; -- no policies: not readable or writable by app users

-- Approved addresses are added with: insert into public.allowed_emails (email) values ('name@example.com');

create function public.signup_allowlist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.allowed_emails where email = lower(btrim(new.email))) then
    raise exception 'Sign-ups are limited to approved email addresses';
  end if;
  return new;
end $$;
revoke execute on function public.signup_allowlist() from public, anon, authenticated;
create trigger signup_allowlist before insert on auth.users
  for each row execute function public.signup_allowlist();
