-- Shop Logger is single-user: only the first account may be created.
create function public.single_user_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users) then
    raise exception 'Sign-ups are closed for this Shop Logger';
  end if;
  return new;
end $$;
revoke execute on function public.single_user_lock() from public, anon, authenticated;
create trigger single_user_lock before insert on auth.users
  for each row execute function public.single_user_lock();
