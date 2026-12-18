-- Tests for schema/migration_profiles_auth_user_fk.sql. Run locally:
--   scripts/test-db.sh up
--   scripts/test-db.sh sql schema/migration_profiles_auth_user_fk.sql schema/test_profiles_auth_user_fk.sql
--   scripts/test-db.sh down
\set ON_ERROR_STOP 1
set client_min_messages = warning;

begin;
-- Live definition; the local harness has neither the function nor its trigger.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer as $f$
begin
  insert into public.profiles (id, email) values (new.id, new.email) on conflict (id) do nothing;
  return new;
end;
$f$;
create or replace trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

do $$
begin
  insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000c1', 'returning@test.invalid');
  delete from auth.users where id = '00000000-0000-4000-8000-0000000000c1';
  assert not exists (select 1 from public.profiles where email = 'returning@test.invalid'),
    'the profile goes with the account';

  insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000c2', 'returning@test.invalid');
  assert (select id from public.profiles where email = 'returning@test.invalid')
    = '00000000-0000-4000-8000-0000000000c2', 'the same email can sign up again';

  begin
    insert into public.profiles (id, email) values ('00000000-0000-4000-8000-0000000000c3', 'nobody@test.invalid');
    assert false, 'a profile needs an account';
  exception when foreign_key_violation then null;
  end;
end $$;
rollback;
