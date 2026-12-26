-- =====================================================================
-- migration_sales_figures.sql (2026-12-26)
-- Monthly Sales and the Customers screen downloaded every live bill (Monthly Sales also every bill
-- item and its cost) to add them up in the browser, so both slowed down as bills grew. These two
-- functions return the same figures already added up. They only read.
--
-- Each returns one jsonb value, so PostgREST's 1000-row cap does not apply. Live sales are as
-- onlyLiveSales in src/admin/lib/billStatus.js: finalized and not cancelled, NULL status counts.
-- orderdate has no time zone: it is the shop's day as typed, so months need no conversion.
--
-- SECURITY INVOKER: the caller's row security applies and no privilege is added.
-- Test: schema/test_sales_figures.sql
-- =====================================================================

-- [{month: 'YYYY-MM', sales, cost}], newest first. sales is net_amount, or payment_amount for bills
-- from before net_amount. cost uses today's purchase price, 0 when missing, as dashboard_period.
-- Shop totals are for superadmins only, as in migration_superadmin_database_rules.sql.
create or replace function public.monthly_sales()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with live_bills as (
    select b.billid, date_trunc('month', b.orderdate) as month,
           coalesce(b.net_amount, b.payment_amount, 0) as sale
      from public.bills b
     where (select public.is_superadmin())
       and b.finalized = true
       and (b.paymentstatus is null or b.paymentstatus <> 'cancelled')
       and b.orderdate is not null
  ),
  sales as (
    select month, sum(sale) as sales from live_bills group by month
  ),
  costs as (
    select lb.month,
           sum(coalesce(case when bi.product_code like 'BCX%' then mi.purchase_price else vc.purchaseprice end, 0)
               * coalesce(bi.quantity, 0)) as cost
      from live_bills lb
      join public.bill_items bi on bi.billid = lb.billid
      left join public.manual_items mi on bi.product_code like 'BCX%' and mi.manual_item_id = bi.product_code
      left join public.variant_costs vc on (bi.product_code like 'BCX%') is not true and vc.variantid = bi.variantid
     group by lb.month
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'month', to_char(s.month, 'YYYY-MM'), 'sales', s.sales, 'cost', coalesce(c.cost, 0)
         ) order by s.month desc), '[]'::jsonb)
    from sales s
    left join costs c using (month);
$$;

-- [{customerid, total_spend, last_purchased_at}] for customers with a live bill. total_spend is the
-- goods' full value less exchange credit, which is not new money. Store credit used stays in.
create or replace function public.customer_spend()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from (
      select b.customerid,
             sum(coalesce(b.totalamount, 0) - coalesce(b.exchange_credit_used, 0)) as total_spend,
             max(b.orderdate) as last_purchased_at
        from public.bills b
       where b.finalized = true
         and (b.paymentstatus is null or b.paymentstatus <> 'cancelled')
         and b.customerid is not null
       group by b.customerid
    ) t;
$$;

revoke all on function public.monthly_sales() from public, anon;
revoke all on function public.customer_spend() from public, anon;
grant execute on function public.monthly_sales() to authenticated;
grant execute on function public.customer_spend() to authenticated;
