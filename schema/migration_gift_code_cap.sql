-- =====================================================================
-- migration_gift_code_cap.sql (2026-12-05, owner approved)
-- Thank-you gift codes issued from now on take at most Rs 1,000 off (10% of an order of Rs 5,000+
-- as before). Checkout already applies discounts.max_discount (_promo_value / pricing.ts), so only
-- the issuing function changes. Codes already issued keep their terms (max_discount null).
-- online_order_gift_code: starts from the live definition (pg_get_functiondef, 2026-12-05,
--   identical to migration_online_orders_gift_code.sql); only max_discount changes.
-- Test: schema/test_gift_code_cap.sql
-- =====================================================================

CREATE OR REPLACE FUNCTION public.online_order_gift_code(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- no 0/O/1/I/L: the code is read off an email and typed by hand
  c_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  c_max_tries constant int := 10;
  -- owner 2026-12-05: 10% stays, capped so an expensive piece does not take a large discount
  c_cap constant numeric := 1000;
  o public.orders;
  v_name text;
  v_code text;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_end date;
  v_try int := 0;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order % not found', p_order_id;
  end if;

  if o.gift_code is not null then
    select d.end_date::date into v_end from public.discounts d where d.code = o.gift_code;
    return jsonb_build_object('code', o.gift_code, 'valid_till', to_char(v_end, 'YYYY-MM-DD'));
  end if;

  -- 'delivered' covers both shipped orders and store-pickup orders once collected
  if o.status <> 'delivered' then
    raise exception 'order % is not delivered (status %), no gift code', o.order_ref, o.status;
  end if;

  v_name := left(regexp_replace(upper(coalesce(substring(o.contact_name from '\S+'), '')), '[^A-Z]', '', 'g'), 10);
  if length(v_name) < 2 then
    v_name := 'GIFT';
  end if;
  v_end := v_today + 60;

  loop
    v_try := v_try + 1;
    v_code := v_name || '-' || (select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::int, 1), '')
                                  from generate_series(1, 4));
    begin
      insert into public.discounts (code, type, value, max_discount, min_total, once_per_customer, exclusive,
          auto_apply, active, storefront_redeemable, single_use, category, product_ids, rules, start_date, end_date)
      values (v_code, 'percentage', 10, c_cap, 5000, false, false,
          false, true, true, true, null, null, null, v_today, v_end);
      exit;
    exception when unique_violation then
      if v_try >= c_max_tries then
        raise exception 'could not find a free gift code for order % after % tries', o.order_ref, c_max_tries;
      end if;
    end;
  end loop;

  update public.orders set gift_code = v_code, updated_at = now() where id = o.id;
  perform public._online_event(o.id, 'gift_code', o.status, o.status, null, jsonb_build_object('code', v_code));
  return jsonb_build_object('code', v_code, 'valid_till', to_char(v_end, 'YYYY-MM-DD'));
end;
$function$;

revoke all on function public.online_order_gift_code(uuid) from public, anon, authenticated;
grant execute on function public.online_order_gift_code(uuid) to service_role;
