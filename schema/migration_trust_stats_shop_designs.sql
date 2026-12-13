-- Trust badges (2026-12-12): the designs count becomes every design in stock in the shop, not only
-- the ones on the storefront. Owner: the shop holds thousands of designs and they are being added
-- online over time; the badge reads "N+ designs / in our shop" and never says how many are online.
-- Floored to 500 so the figure reads as a steady shop size, not a number that moves every few days.
-- Everything else in _trust_stats_on is unchanged from migration_trust_stats.sql.
-- Apply: supabase db query --remote --yes -f schema/migration_trust_stats_shop_designs.sql
-- Test: schema/test_trust_stats.sql.

create or replace function public._trust_stats_on(p_today date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c_projection_after_days constant int := 90;
  v_fy_start date := make_date(
    extract(year from p_today)::int - case when extract(month from p_today) < 4 then 1 else 0 end, 4, 1);
  v_from date;
  v_to date;
  v_orders int;
  v_customers int;
  v_latest date;
  v_orders_out int;
  v_mode text;
  v_customers_mode text;
  v_designs int;
begin
  select count(*), count(distinct b.customerid), max(b.orderdate::date)
    into v_orders, v_customers, v_latest
    from public.bills b
   where b.finalized
     and b.paymentstatus is distinct from 'cancelled'
     and b.orderdate::date between v_fy_start and p_today;

  if p_today - v_fy_start >= c_projection_after_days and v_orders > 0 then
    v_orders_out := greatest(
      floor(v_orders * 365.0 / (v_latest - v_fy_start + 1) / 50)::int * 50,
      floor(v_orders / 50.0)::int * 50);
    v_mode := 'projected';
    v_customers_mode := 'this_year';
  else
    v_from := (v_fy_start - interval '1 year')::date;
    v_to := v_fy_start - 1;
    v_mode := 'last_year';
    if not exists (
      select 1 from public.bills b
       where b.finalized
         and b.paymentstatus is distinct from 'cancelled'
         and b.orderdate::date between v_from and v_to
    ) then
      v_from := (p_today - interval '12 months')::date;
      v_to := p_today;
      v_mode := 'past_year';
    end if;

    select floor(count(*) / 50.0)::int * 50, count(distinct b.customerid)
      into v_orders_out, v_customers
      from public.bills b
     where b.finalized
       and b.paymentstatus is distinct from 'cancelled'
       and b.orderdate::date between v_from and v_to;
    v_customers_mode := v_mode;
  end if;

  select floor(count(*) / 500.0)::int * 500 into v_designs
    from public.products p
   where exists (select 1 from public.productsizecolors v where v.productid = p.productid and v.stock > 0);

  return jsonb_build_object(
    'orders', v_orders_out,
    'orders_mode', v_mode,
    'customers', floor(v_customers / 10.0)::int * 10,
    'customers_mode', v_customers_mode,
    'designs', v_designs,
    'since_year', 2017
  );
end;
$$;

revoke all on function public._trust_stats_on(date) from public, anon, authenticated;
