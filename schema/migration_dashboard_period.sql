-- =====================================================================
-- migration_dashboard_period.sql (2026-12-05, owner approved)
-- The Sales Dashboard loaded one period with about ten requests in a row (bills, paged
-- bill_items, bill_salespersons, manual_items, then variant_costs in chunks with URLs near
-- 12k characters), about 8.6 s in all. dashboard_period returns the same rows in one call.
--
-- One jsonb value, not a set of rows, so PostgREST's 1000-row cap does not apply.
-- {bills: [{billid, net_amount, orderdate, applied_codes}],
--  items: [{billid, product_code, variantid, quantity, total, discount_total, category, cost_price}]}
--   - bills are live sales, as onlyLiveSales in src/admin/lib/billStatus.js: finalized and not
--     cancelled; a NULL paymentstatus counts (NULL <> 'cancelled' is not true in SQL).
--   - orderdate in [p_start, p_end): p_end is the first day after the period.
--   - net_amount falls back to payment_amount, then 0, as the page did.
--   - cost_price: manual items (product_code BCX...) from manual_items.purchase_price, other
--     lines from the variant_costs view; 0 when missing, as the page did.
--
-- SECURITY INVOKER: the caller's row security applies. bills, bill_items and manual_items are
-- admin_only and variant_costs returns rows only for is_admin(), so a non-admin gets empty lists
-- and never a cost. No privilege is added.
-- Test: schema/test_dashboard_period.sql
-- =====================================================================

create or replace function public.dashboard_period(p_start date, p_end date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with live_bills as (
    select b.billid,
           coalesce(b.net_amount, b.payment_amount, 0) as net_amount,
           b.orderdate,
           b.applied_codes
      from public.bills b
     where b.finalized = true
       and (b.paymentstatus is null or b.paymentstatus <> 'cancelled')
       and b.orderdate >= p_start
       and b.orderdate < p_end
  ),
  lines as (
    select bi.bill_item_id, bi.billid, bi.product_code, bi.variantid, bi.quantity, bi.total,
           bi.discount_total, bi.category,
           coalesce(bi.product_code like 'BCX%', false) as is_manual
      from public.bill_items bi
      join live_bills lb on lb.billid = bi.billid
  )
  select jsonb_build_object(
    'bills', coalesce((select jsonb_agg(to_jsonb(lb) order by lb.billid) from live_bills lb), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'billid', l.billid,
               'product_code', l.product_code,
               'variantid', l.variantid,
               'quantity', l.quantity,
               'total', l.total,
               'discount_total', l.discount_total,
               'category', l.category,
               'cost_price', coalesce(case when l.is_manual then mi.purchase_price else vc.purchaseprice end, 0)
             ) order by l.bill_item_id)
        from lines l
        left join public.manual_items mi on l.is_manual and mi.manual_item_id = l.product_code
        left join public.variant_costs vc on not l.is_manual and vc.variantid = l.variantid
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.dashboard_period(date, date) from public, anon;
grant execute on function public.dashboard_period(date, date) to authenticated;
