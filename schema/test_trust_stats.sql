-- Tests for migration_trust_stats.sql.
-- Run locally: scripts/test-db.sh up, then scripts/test-db.sh sql schema/migration_trust_stats.sql
-- schema/test_trust_stats.sql. Also passes with schema/migration_bill_stock_reduced.sql and
-- schema/migration_bill_status_states.sql loaded first (the live bill triggers). Dates are fixed
-- through _trust_stats_on(p_today); everything rolls back.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

begin;
-- Empty tables: everything floors to 0 (the app falls back to its own numbers on 0).
truncate public.bills, public.customers cascade;
truncate public.productimages, public.productsizecolors cascade;
truncate public.products cascade;
do $$
begin
  assert public.get_trust_stats() = '{"orders": 0, "orders_mode": "past_year", "customers": 0,
    "customers_mode": "past_year", "designs": 0, "since_year": 2017}'::jsonb,
    format('empty: %s', public.get_trust_stats());
end $$;

-- 140 counted bills, one a day from 2026-04-01 to 2026-08-18, over 37 customers, plus bills
-- that must not count.
insert into public.customers (customerid, customer_ulid, first_name)
select g, lpad(g::text, 26, '0'), 'x'
from generate_series(1, 37) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(1001, 1060) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(2001, 2030) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(3001, 3030) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(4001, 4030) g
union all select g, lpad(g::text, 26, '0'), 'x' from generate_series(5001, 5100) g;
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 1 + (g % 37), date '2026-04-01' + g, true,
       case when g % 2 = 0 then 'finalized' else 'partial' end
from generate_series(0, 139) g;
-- Cancelled after finalizing, later than every counted bill. Live refuses a bill inserted
-- cancelled (BILL_BAD_TRANSITION) and lets only bill_cancel cancel, so do what bill_cancel does.
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 2000 + g, date '2026-12-10', true, 'finalized' from generate_series(1, 30) g;
do $$
begin
  perform set_config('app.bill_cancel', 'on', true);
  update public.bills set paymentstatus = 'cancelled' where customerid between 2001 and 2030;
  perform set_config('app.bill_cancel', '', true);
end $$;
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 3000 + g, date '2026-12-10', false, 'draft' from generate_series(1, 30) g;           -- drafts
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 4000 + g, date '2026-12-20', true, 'finalized' from generate_series(1, 30) g;        -- after "today"

-- 99 products shown and in stock (floors to 50), so any wrongly counted product tips it to 100.
insert into public.products (productid, name, purchaseprice, retailprice)
select 'T' || g, 'x', 1, case when g > 105 then 0 else 100 end from generate_series(1, 120) g;
insert into public.productimages (productid, imageurl)
select 'T' || g, 'https://x.test/a.webp' from generate_series(1, 120) g where g not between 100 and 102;  -- 100-102: no photo
insert into public.productsizecolors (productid, size, color, stock, variantid)
select 'T' || g, 'M', 'Blue', case when g between 103 and 105 then 0 else 1 end, gen_random_uuid()
from generate_series(1, 120) g;                                                                   -- 103-105: sold out; 106+: price 0

-- Day 89 of FY 2026-27 with no bills in FY 2025-26: rolling 12 months, bills 2026-04-01..06-29.
do $$
begin
  assert public._trust_stats_on('2026-06-29') = '{"orders": 50, "orders_mode": "past_year", "customers": 30,
    "customers_mode": "past_year", "designs": 50, "since_year": 2017}'::jsonb,
    format('rolling: %s', public._trust_stats_on('2026-06-29'));
end $$;

-- 60 bills in FY 2025-26, on its last day, over 60 customers.
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 1000 + g, timestamp '2026-03-31 18:00', true, 'finalized' from generate_series(1, 60) g;

do $$
declare
  r jsonb;
begin
  -- Day 89: still last year.
  r := public._trust_stats_on('2026-06-29');
  assert r = '{"orders": 50, "orders_mode": "last_year", "customers": 60,
    "customers_mode": "last_year", "designs": 50, "since_year": 2017}'::jsonb, format('day 89: %s', r);
  -- Day 90: projected. 91 bills over 91 days -> 365 a year.
  r := public._trust_stats_on('2026-06-30');
  assert r = '{"orders": 350, "orders_mode": "projected", "customers": 30,
    "customers_mode": "this_year", "designs": 50, "since_year": 2017}'::jsonb, format('day 90: %s', r);
  -- The rate runs to the latest counted bill (2026-08-18, 140 days), not to today (256 days,
  -- which would give 150). Cancelled and draft bills on 12-10 and the bills after today do
  -- not move it.
  r := public._trust_stats_on('2026-12-12');
  assert r = '{"orders": 350, "orders_mode": "projected", "customers": 30,
    "customers_mode": "this_year", "designs": 50, "since_year": 2017}'::jsonb, format('latest bill: %s', r);
  -- Day 89 of FY 2027-28: FY 2026-27 in full, 140 + 30 bills over 37 + 30 customers.
  r := public._trust_stats_on('2027-06-29');
  assert r = '{"orders": 150, "orders_mode": "last_year", "customers": 60,
    "customers_mode": "last_year", "designs": 50, "since_year": 2017}'::jsonb, format('next year: %s', r);
  -- get_trust_stats is the same thing on today's India date.
  assert public.get_trust_stats() = public._trust_stats_on((now() at time zone 'Asia/Kolkata')::date),
    'get_trust_stats uses the Asia/Kolkata date';
end $$;

-- FY 2027-28 has 366 days. 100 bills by its last day project to 99.7, floored to 50, but the
-- badge never shows fewer than the bills already counted: 100.
insert into public.bills (customerid, orderdate, finalized, paymentstatus)
select 5000 + g, case when g = 100 then date '2028-03-31' else date '2027-04-01' end, true, 'finalized'
from generate_series(1, 100) g;
do $$
declare
  r jsonb := public._trust_stats_on('2028-03-31');
begin
  assert r = '{"orders": 100, "orders_mode": "projected", "customers": 100,
    "customers_mode": "this_year", "designs": 50, "since_year": 2017}'::jsonb, format('not below actual: %s', r);
end $$;

-- anon and authenticated can call it, and get the same rounded numbers.
create temp table _owner_view on commit drop as select public.get_trust_stats() as r;
grant select on _owner_view to anon, authenticated;
set local role anon;
do $$ begin assert public.get_trust_stats() = (select r from _owner_view), 'anon call'; end $$;
reset role;
set local role authenticated;
do $$ begin assert public.get_trust_stats() = (select r from _owner_view), 'authenticated call'; end $$;
reset role;

-- anon still cannot read bills directly: refused outright (test harness) or
-- filtered to no rows by RLS (live grants select, the admin_only policy hides rows).
set local role anon;
do $$
declare n bigint;
begin
  begin
    select count(*) into n from public.bills;
    assert n = 0, 'anon read bills';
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
  assert not has_function_privilege('public', 'public._trust_stats_on(date)', 'execute'), 'PUBLIC can run the helper';
  assert not has_function_privilege('anon', 'public._trust_stats_on(date)', 'execute'), 'anon can run the helper';
  assert not has_function_privilege('authenticated', 'public._trust_stats_on(date)', 'execute'), 'authenticated can run the helper';
end $$;

select 'test_trust_stats: all passed' as result;
