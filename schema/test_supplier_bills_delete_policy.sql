-- Test for migration_supplier_bills_delete_policy.sql. The local harness has no
-- storage schema, so run it on live data; everything is rolled back:
--   scripts/prod-dry-run.sh schema/migration_supplier_bills_delete_policy.sql \
--     schema/test_supplier_bills_delete_policy.sql
-- Only touches its own two rows (names under policy-test/), never a real file.
begin;
-- Storage blocks direct SQL deletes unless this is set; the Storage API sets it too.
select set_config('storage.allow_delete_query', 'true', true);
insert into storage.objects (bucket_id, name) values
  ('supplier-bills', 'policy-test/a.pdf'),
  ('invoices', 'policy-test/a.pdf');

-- A signed-in person who is not an admin deletes nothing.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-00000000dead","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  delete from storage.objects where name = 'policy-test/a.pdf';
  get diagnostics n = row_count;
  assert n = 0, format('non-admin deleted %s files', n);
end $$;
reset role;

-- A visitor who is not signed in deletes nothing.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
declare n int;
begin
  delete from storage.objects where name = 'policy-test/a.pdf';
  get diagnostics n = row_count;
  assert n = 0, format('visitor deleted %s files', n);
end $$;
reset role;

-- An active admin deletes the supplier file, and not the one in "invoices".
select set_config('request.jwt.claims', json_build_object('sub',
  (select id from public.profiles where role in ('admin', 'superadmin') and is_active limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
do $$
declare n int;
begin
  assert public.is_admin(), 'no active admin to test with';
  delete from storage.objects where name = 'policy-test/a.pdf';
  get diagnostics n = row_count;
  assert n = 1, format('admin deleted %s files, expected only the supplier one', n);
end $$;
reset role;

do $$
begin
  assert (select array_agg(bucket_id) from storage.objects where name = 'policy-test/a.pdf')
         = array['invoices'], 'wrong file deleted';
end $$;
rollback;
