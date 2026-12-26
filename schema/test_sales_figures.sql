-- Tests for schema/migration_sales_figures.sql on live data; rolled back by the dry run:
--   scripts/prod-dry-run.sh schema/migration_sales_figures.sql schema/test_sales_figures.sql
-- Compares each function with the sums the pages made in the browser, written a different way
-- (one subquery per bill). Returns pass and fail counts only, never figures.
create temp table _sf (label text, passed boolean) on commit drop;
grant all on _sf to authenticated, anon;

create function pg_temp.sign_in(p_role text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', coalesce((select id::text from public.profiles where role = p_role and is_active limit 1),
                                      '00000000-0000-4000-8000-0000000000d9'), 'role', 'authenticated')::text, true);
$$;

create temp table _live on commit drop as
  select b.*, (select coalesce(sum(coalesce(bi.quantity, 0) * coalesce(
                 case when bi.product_code like 'BCX%'
                   then (select mi.purchase_price from public.manual_items mi where mi.manual_item_id = bi.product_code)
                   else (select p.purchaseprice from public.productsizecolors v join public.products p using (productid)
                          where v.variantid = bi.variantid) end, 0)), 0)
                 from public.bill_items bi where bi.billid = b.billid) as cost
    from public.bills b
   where b.finalized and coalesce(b.paymentstatus, '') <> 'cancelled';
grant select on _live to authenticated;

select pg_temp.sign_in('superadmin');
set local role authenticated;
insert into _sf select 'monthly sales match', not exists (
  (select to_char(orderdate, 'YYYY-MM'), round(sum(coalesce(net_amount, payment_amount, 0)), 2), round(sum(cost), 2)
     from _live where orderdate is not null group by 1
   except select x ->> 'month', round((x ->> 'sales')::numeric, 2), round((x ->> 'cost')::numeric, 2)
            from jsonb_array_elements(public.monthly_sales()) x));
insert into _sf select 'one row per month', jsonb_array_length(public.monthly_sales()) =
  (select count(distinct to_char(orderdate, 'YYYY-MM')) from _live where orderdate is not null);
insert into _sf select 'months exist, so the match is not empty', jsonb_array_length(public.monthly_sales()) > 1;
insert into _sf select 'customer spend matches', not exists (
  (select customerid, sum(coalesce(totalamount, 0)) - sum(coalesce(exchange_credit_used, 0)), max(orderdate)
     from _live where customerid is not null group by 1
   except select (x ->> 'customerid')::int, (x ->> 'total_spend')::numeric, (x ->> 'last_purchased_at')::timestamp
            from jsonb_array_elements(public.customer_spend()) x));
insert into _sf select 'one row per customer', jsonb_array_length(public.customer_spend()) =
  (select count(distinct customerid) from _live);
reset role;

-- A signed-in shopper has no profile role: both must come back empty.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d9","role":"authenticated"}', true);
set local role authenticated;
insert into _sf select 'a shopper sees no sales', public.monthly_sales() = '[]'::jsonb;
insert into _sf select 'a shopper sees no spend', public.customer_spend() = '[]'::jsonb;
reset role;
insert into _sf select 'anon cannot run either', not has_function_privilege('anon', 'public.monthly_sales()', 'execute')
  and not has_function_privilege('anon', 'public.customer_spend()', 'execute');

select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed,
       coalesce(string_agg(label, '; ') filter (where not passed), '') as failures from _sf;
