-- Tests for schema/migration_superadmin_database_rules.sql. Needs live rows; run rolled back:
--   scripts/prod-dry-run.sh schema/migration_superadmin_database_rules.sql schema/test_superadmin_database_rules.sql
\set ON_ERROR_STOP 1

begin;
create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;
-- Rows written, or 0 when row security refuses.
create function pg_temp.wrote(p_sql text) returns int language plpgsql as $$
declare
  n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then
  return 0;
end $$;
grant execute on function pg_temp.as_user(text), pg_temp.wrote(text) to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'boss@test.invalid'),
  ('00000000-0000-4000-8000-0000000000a2', 'plain@test.invalid');
insert into public.profiles (id, email, role, is_active) values
  ('00000000-0000-4000-8000-0000000000a1', 'boss@test.invalid', 'superadmin', true),
  ('00000000-0000-4000-8000-0000000000a2', 'plain@test.invalid', 'admin', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;

set local role authenticated;
do $$
declare
  stmt text;
  locked text[] := array[
    'insert into public.categories (categoryid, name) values (''ZZ'', ''zz-test'')',
    'update public.categories set name = name',
    'update public.salespersons set active = active',
    'update public.colors set hex = hex',
    'update public.sizes set label = label',
    'update public.fabrics set sort_order = sort_order',
    'update public.color_families set hex = hex',
    'insert into public.color_families (family) values (''zz-test'')'
  ];
begin
  perform pg_temp.as_user('00000000-0000-4000-8000-0000000000a2');
  foreach stmt in array locked loop
    assert pg_temp.wrote(stmt) = 0, 'admin must not: ' || stmt;
  end loop;
  assert not exists (select 1 from public.monthly_sales_history), 'admin reads no past monthly sales';
  assert not exists (select 1 from public.inventory_stats_by_category()), 'admin gets no stock value';
  assert public.dashboard_period('2026-11-01', '2026-12-01') = '{"bills": [], "items": []}', 'admin gets no dashboard';

  -- What an admin's daily work needs.
  assert exists (select 1 from public.categories), 'admin reads categories';
  assert exists (select 1 from public.salespersons), 'admin reads salespersons';
  assert exists (select 1 from public.bills), 'admin reads bills';
  assert exists (select 1 from public.products_admin where purchaseprice > 0), 'admin reads costs';
  assert pg_temp.wrote('insert into public.colors (code) values (''zz-test'')') = 1, 'admin adds a colour';
  assert pg_temp.wrote('insert into public.fabrics (code, sort_order) values (''zz-test'', 9999)') = 1, 'admin adds a fabric';
  assert pg_temp.wrote('insert into public.sizes (code, label, size_type, sort_order)
    select ''zz-test'', ''z'', min(size_type), 9999 from public.sizes') = 1, 'admin adds a size';
  assert pg_temp.wrote('insert into public.products (productid, name, categoryid, purchaseprice, retailprice)
    select ''BC2999'', ''x'', min(categoryid), 1, 2 from public.categories') = 1, 'admin adds a product';

  perform pg_temp.as_user('00000000-0000-4000-8000-0000000000a1');
  foreach stmt in array locked loop
    assert pg_temp.wrote(stmt) > 0, 'superadmin can: ' || stmt;
  end loop;
  assert exists (select 1 from public.monthly_sales_history), 'superadmin reads past monthly sales';
  assert exists (select 1 from public.inventory_stats_by_category()), 'superadmin gets stock value';
  assert jsonb_array_length(public.dashboard_period('2026-11-01', '2026-12-01') -> 'bills') > 0, 'superadmin gets the dashboard';
end $$;
rollback;
