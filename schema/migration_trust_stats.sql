-- Storefront trust badges: rounded-down shop counts the public site can show.
--
-- The storefront uses the anon key and cannot read bills (RLS). This SECURITY DEFINER
-- function returns only rounded-down totals, so exact business numbers never leave the DB.
-- Counts are for the Indian financial year (1 April to 31 March, Asia/Kolkata date):
--   orders, orders_mode
--     'projected'  from day 90 of the year: this year's bills so far, scaled to a full year
--                  at the rate up to the latest entered bill (bills are entered weeks late,
--                  so measuring up to today would understate it), floored to 50 and never
--                  below the bills already counted (floored to 50).
--     'last_year'  in the first 90 days, or before any bill of this year is entered: the
--                  previous financial year's count, floored to 50.
--     'past_year'  when the previous financial year has no bills (before the shop's data
--                  starts): bills in the last 12 months, floored to 50.
--   customers, customers_mode
--     distinct customers on the same bills, floored to 10; mode 'this_year' when orders
--     are projected, otherwise the same mode as orders.
--   designs    products the storefront shows (retailprice > 0 and has a photo, the same
--              rule as the "storefront ... read products" policies) with a variant in
--              stock, floored to 50. In stock because the badge says "in stock now".
--   since_year 2017
-- A bill counts when finalized and not cancelled. A finalized bill keeps finalized = true
-- when cancelled, so paymentstatus is checked too (schema/migration_bill_status_states.sql).
--
-- _trust_stats_on(p_today) holds the logic so tests can fix the date; only get_trust_stats()
-- is granted to the API roles.
--
-- Apply once via `supabase db query --linked -- "$(cat <file>)"` or the Supabase SQL editor.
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

  select floor(count(*) / 50.0)::int * 50 into v_designs
    from public.products p
   where p.retailprice > 0
     and exists (select 1 from public.productimages pi where pi.productid = p.productid)
     and exists (select 1 from public.productsizecolors v where v.productid = p.productid and v.stock > 0);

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

create or replace function public.get_trust_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public._trust_stats_on((now() at time zone 'Asia/Kolkata')::date);
$$;

revoke all on function public.get_trust_stats() from public;
grant execute on function public.get_trust_stats() to anon, authenticated;
