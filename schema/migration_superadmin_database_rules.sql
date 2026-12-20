-- Settings and shop totals that only superadmins see in the app are now superadmin-only in the
-- database too (2026-12-19). Needs schema/migration_profiles_superadmin_write.sql (is_superadmin).
--
-- Admins keep what their work needs: reading all of these, and adding a colour, size or fabric
-- while entering a product. They also keep product costs, which they type in on new stock.

-- Categories (public read policies stay as they are)
drop policy admin_only on public.categories;
create policy categories_superadmin_write on public.categories
  for all to authenticated
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));

-- Salespersons: bills list them, so admins still read
drop policy admin_only on public.salespersons;
create policy salespersons_admin_read on public.salespersons
  for select to authenticated using ((select public.is_admin()));
create policy salespersons_superadmin_write on public.salespersons
  for all to authenticated
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));

-- Attributes: admins add, only superadmins rename, regroup or hide
alter policy "admin update colors" on public.colors
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
alter policy "admin update sizes" on public.sizes
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
alter policy "admin update fabrics" on public.fabrics
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
alter policy "admin update color_families" on public.color_families
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
alter policy "admin insert color_families" on public.color_families
  with check ((select public.is_superadmin()));

-- Shop totals: past monthly sales, the dashboard's figures, and stock value
alter policy admin_only on public.monthly_sales_history using ((select public.is_superadmin()));

CREATE OR REPLACE FUNCTION public.dashboard_period(p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with live_bills as (
    select b.billid,
           coalesce(b.net_amount, b.payment_amount, 0) as net_amount,
           b.orderdate,
           b.applied_codes
      from public.bills b
     where (select public.is_superadmin())
       and b.finalized = true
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
$function$;

CREATE OR REPLACE FUNCTION public.inventory_stats_by_category()
 RETURNS TABLE(category text, unique_product_count integer, total_units integer, total_purchase_value numeric, total_retail_value numeric)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with product_stock as (
    select
      p.productid,
      p.categoryid,
      sum(psc.stock) as total_stock,
      p.purchaseprice,
      p.retailprice
    from products p
    join productsizecolors psc
      on p.productid = psc.productid
    where (select public.is_superadmin())
    group by
      p.productid,
      p.categoryid,
      p.purchaseprice,
      p.retailprice
  )
  select
    coalesce(c.name, 'Uncategorized') as category,
    count(ps.productid) as unique_product_count,
    sum(ps.total_stock) as total_units,
    sum(ps.total_stock * ps.purchaseprice) as total_purchase_value,
    sum(ps.total_stock * ps.retailprice) as total_retail_value
  from product_stock ps
  left join categories c
    on c.categoryid = ps.categoryid
  group by coalesce(c.name, 'Uncategorized')
  order by category;
$function$;
