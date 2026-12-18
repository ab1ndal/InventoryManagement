-- A profile belongs to a login account (2026-12-18). Nothing tied the two together, so deleting an
-- account in Supabase left its profile behind. profiles.email is unique, so when that person signed
-- in again handle_new_user() hit the old row and the whole sign-up failed with "Database error
-- saving new user".
--
-- Cascade removes the profile with the account. An account whose profile is named in history
-- (activity_log and others reference profiles) can no longer be deleted: deactivate it instead.
--
-- Fails if any profile has no account. Find them with:
--   select id, email from public.profiles p
--    where not exists (select 1 from auth.users u where u.id = p.id);
alter table public.profiles
  add constraint profiles_id_fkey foreign key (id) references auth.users (id) on delete cascade;
