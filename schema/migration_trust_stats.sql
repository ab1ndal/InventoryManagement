-- Storefront trust badges: rounded-down shop counts the public site can show.
--
-- The storefront uses the anon key and cannot read bills (RLS). This SECURITY DEFINER
-- function returns only rounded-down totals, so exact business numbers never leave the DB:
--   orders     finalized, not cancelled bills dated in the last 12 months, floored to 50
--   customers  distinct customers on those bills, floored to 10
--   designs    products the storefront shows (retailprice > 0 and has a photo, the same
--              rule as the "storefront ... read products" policies) with a variant in
--              stock, floored to 50. In stock because the badge says "in stock now".
--   since_year 2017
-- A finalized bill keeps finalized = true when cancelled, so paymentstatus is checked too
-- (schema/migration_bill_status_states.sql).
--
-- Apply once via `supabase db query --linked -- "$(cat <file>)"` or the Supabase SQL editor.
-- Test: schema/test_trust_stats.sql.

create or replace function public.get_trust_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with fulfilled as (
    select b.customerid
    from public.bills b
    where b.finalized
      and b.paymentstatus is distinct from 'cancelled'
      and b.orderdate >= current_date - interval '12 months'
  ),
  designs as (
    select count(*) as n
    from public.products p
    where p.retailprice > 0
      and exists (select 1 from public.productimages pi where pi.productid = p.productid)
      and exists (select 1 from public.productsizecolors v where v.productid = p.productid and v.stock > 0)
  )
  select jsonb_build_object(
    'orders', (select floor(count(*) / 50.0)::int * 50 from fulfilled),
    'customers', (select floor(count(distinct customerid) / 10.0)::int * 10 from fulfilled),
    'designs', (select floor(n / 50.0)::int * 50 from designs),
    'since_year', 2017
  );
$$;

revoke all on function public.get_trust_stats() from public;
grant execute on function public.get_trust_stats() to anon, authenticated;
