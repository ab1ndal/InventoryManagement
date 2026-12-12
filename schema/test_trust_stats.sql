-- Tests for migration_trust_stats.sql.
-- Run locally: scripts/test-db.sh up, then scripts/test-db.sh sql schema/migration_trust_stats.sql
-- schema/test_trust_stats.sql
\set ON_ERROR_STOP 1
set client_min_messages = warning;

begin;
-- Empty tables: everything floors to 0 (the app falls back to its own numbers on 0).
truncate public.bills, public.customers cascade;
truncate public.productimages, public.productsizecolors cascade;
truncate public.products cascade;
do $$
begin
  assert public.get_trust_stats() = '{"orders": 0, "customers": 0, "designs": 0, "since_year": 2017}'::jsonb,
    format('empty: %s', public.get_trust_stats());
end $$;

-- 123 counted bills over 37 customers, plus bills that must not count.
insert into public.customers (customerid, customer_ulid, first_name)
select g, lpad(g::text, 26, '0'), 'x' from generate_series(1, 37) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(1001, 1030) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(2001, 2030) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(3001, 3030) g;
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 1 + (g % 37), current_date - make_interval(days => g % 200), true,
       case when g % 2 = 0 then 'finalized' else 'partial' end
from generate_series(0, 122) g;
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 1000 + g, current_date - interval '12 months' - interval '1 minute', true, 'finalized'
from generate_series(1, 30) g;                                                       -- older than a year
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 2000 + g, current_date - 5, true, 'cancelled' from generate_series(1, 30) g;          -- cancelled after finalizing
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 3000 + g, current_date - 5, false, 'draft' from generate_series(1, 30) g;             -- drafts

-- 99 products shown and in stock (floors to 50), so any wrongly counted product tips it to 100.
insert into public.products (productid, name, purchaseprice, retailprice)
select 'T' || g, 'x', 1, case when g > 105 then 0 else 100 end from generate_series(1, 120) g;
insert into public.productimages (productid, imageurl)
select 'T' || g, 'https://x.test/a.webp' from generate_series(1, 120) g where g not between 100 and 102;  -- 100-102: no photo
insert into public.productsizecolors (productid, size, color, stock, variantid)
select 'T' || g, 'M', 'Blue', case when g between 103 and 105 then 0 else 1 end, gen_random_uuid()
from generate_series(1, 120) g;                                                                   -- 103-105: sold out; 106+: price 0

do $$
begin
  assert public.get_trust_stats() = '{"orders": 100, "customers": 30, "designs": 50, "since_year": 2017}'::jsonb,
    format('rounded: %s', public.get_trust_stats());
end $$;

-- anon and authenticated can call it, and get the same rounded numbers.
set local role anon;
do $$ begin assert (public.get_trust_stats() ->> 'orders')::int = 100, 'anon call'; end $$;
reset role;
set local role authenticated;
do $$ begin assert (public.get_trust_stats() ->> 'customers')::int = 30, 'authenticated call'; end $$;
reset role;

-- anon still cannot read bills directly.
set local role anon;
do $$
begin
  begin
    perform 1 from public.bills limit 1;
    assert false, 'anon read bills';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
rollback;

-- PUBLIC has no execute: a role with no grant is refused.
do $$
begin
  assert not has_function_privilege('public', 'public.get_trust_stats()', 'execute'), 'PUBLIC can execute';
  assert has_function_privilege('anon', 'public.get_trust_stats()', 'execute'), 'anon cannot execute';
end $$;

select 'test_trust_stats: all passed' as result;
