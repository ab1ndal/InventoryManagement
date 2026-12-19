-- Only a superadmin may change who has access (2026-12-18). The Admin page already hid the role and
-- Deactivate controls from plain admins, but the table's one policy let any active admin write any
-- profile, including their own role.
--
-- Admins keep reading every profile. New profiles come from handle_new_user() and
-- claim_admin_invite(), which run as the owner, so no insert or delete policy is needed.
create function public.is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role = 'superadmin' and p.is_active is not false
  );
$$;
revoke all on function public.is_superadmin() from public, anon;
grant execute on function public.is_superadmin() to authenticated;

drop policy profiles_admin_all on public.profiles;
create policy profiles_admin_read on public.profiles
  for select to authenticated using ((select public.is_admin()));
create policy profiles_superadmin_update on public.profiles
  for update to authenticated
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
