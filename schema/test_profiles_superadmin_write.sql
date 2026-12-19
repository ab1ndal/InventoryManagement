-- Tests for schema/migration_profiles_superadmin_write.sql. Run on live data, rolled back:
--   scripts/prod-dry-run.sh schema/migration_profiles_superadmin_write.sql schema/test_profiles_superadmin_write.sql
\set ON_ERROR_STOP 1

begin;
create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_sub, true),
         set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'boss@test.invalid'),
  ('00000000-0000-4000-8000-0000000000a2', 'plain@test.invalid'),
  ('00000000-0000-4000-8000-0000000000a3', 'shopper@test.invalid');
insert into public.profiles (id, email, role, is_active) values
  ('00000000-0000-4000-8000-0000000000a1', 'boss@test.invalid', 'superadmin', true),
  ('00000000-0000-4000-8000-0000000000a2', 'plain@test.invalid', 'admin', true),
  ('00000000-0000-4000-8000-0000000000a3', 'shopper@test.invalid', 'user', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;

set local role authenticated;
do $$
declare
  n int;
begin
  perform pg_temp.as_user('00000000-0000-4000-8000-0000000000a2');
  select count(*) into n from public.profiles where email like '%@test.invalid';
  assert n = 3, 'admin still reads every profile';
  update public.profiles set role = 'superadmin' where id = auth.uid();
  get diagnostics n = row_count;
  assert n = 0, 'admin cannot promote themselves';
  update public.profiles set is_active = false where email = 'boss@test.invalid';
  get diagnostics n = row_count;
  assert n = 0, 'admin cannot deactivate a superadmin';

  perform pg_temp.as_user('00000000-0000-4000-8000-0000000000a3');
  select count(*) into n from public.profiles;
  assert n = 1, 'a shopper reads only their own profile';
  update public.profiles set role = 'admin' where id = auth.uid();
  get diagnostics n = row_count;
  assert n = 0, 'a shopper cannot promote themselves';

  perform pg_temp.as_user('00000000-0000-4000-8000-0000000000a1');
  update public.profiles set role = 'admin', is_active = false where email = 'shopper@test.invalid';
  get diagnostics n = row_count;
  assert n = 1, 'superadmin changes role and access';
end $$;
rollback;
