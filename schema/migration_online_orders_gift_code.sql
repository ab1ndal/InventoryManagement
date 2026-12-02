-- Thank-you gift code + "last piece" flag for online orders.
-- After an online order is delivered (a store-pickup order also ends as 'delivered' when
-- collected, see migration_online_orders_pickup.sql), the shop emails the customer a personal
-- one-time code like PIYUSH-7K3Q: 10% off, minimum order ₹5,000, no cap, website checkout only,
-- usable ONCE in total (by the customer or a friend), valid 60 days. The email may also say an
-- item was the last piece, so each order line records whether its sale took the last unit(s).
-- Run after migration_order_item_customer_title.sql. Idempotent; no BEGIN/COMMIT.
--
-- ============================== CONTRACT ==============================
-- discounts.single_use boolean not null default false
--   Usable once in total across all customers. Enforced only by online checkout (a 'once'
--   promo_reservations row per code), so the shop billing screen hides these codes.
-- orders.gift_code text references discounts(code): the code issued for this order, if any.
-- order_items.last_piece boolean: null = unknown (paid before this migration or never took
--   stock), true = this sale took the last unit(s) of that variant, false = stock remained.
--   Set once, by trigger, when stock_taken first goes from 0 to > 0 (payment).
-- online_order_gift_code(p_order_id uuid) returns jsonb {code, valid_till: 'YYYY-MM-DD'}
--   Order must exist and be 'delivered'. Idempotent: a second call returns the same code.
--   Inserts a discounts row (percentage 10, min_total 5000, no cap, storefront only, single_use,
--   start IST today, end IST today + 60 days, valid through that date inclusive) and logs event
--   'gift_code'. Execute granted to service_role only.
-- online_order_create: starts from the live definition (pg_get_functiondef, 2026-12-02,
--   identical to migration_order_item_customer_title.sql) verbatim; only the promo reservation
--   block changes: a single_use code also reserves (code, 'once'), 'code not valid' on conflict.
--   The unique index promo_reservations_active_key then blocks a second order while the first
--   is held or used; _online_release_holds (expiry / failed payment) frees it, and the late-
--   payment re-hold in online_order_confirm_payment turns a conflict into refund_required.
-- online_code_check: starts from the live definition (2026-12-02) verbatim; a single_use code
--   is 'invalid' while any of its promo_reservations rows is held or used.
-- =====================================================================

alter table public.discounts add column if not exists single_use boolean not null default false;
comment on column public.discounts.single_use is
  'Usable once in total across all customers. Enforced only by online checkout, so the shop billing screen hides these codes.';

alter table public.orders add column if not exists gift_code text references public.discounts(code);
comment on column public.orders.gift_code is
  'Thank-you gift code issued for this order after delivery (online_order_gift_code).';

alter table public.order_items add column if not exists last_piece boolean;
comment on column public.order_items.last_piece is
  'null = unknown (paid before this column existed, or took no stock); true = this sale took the last unit(s) of the variant; false = stock remained.';

-- online_order_create: live definition verbatim plus the single_use 'once' reservation.
CREATE OR REPLACE FUNCTION public.online_order_create(p_order jsonb, p_items jsonb, p_auth_user uuid)
 RETURNS TABLE(order_id uuid, order_ref text, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_existing public.orders;
  v_order public.orders;
  v_attempt uuid := nullif(p_order ->> 'attempt_key', '')::uuid;
  v_phone text := public._normalize_phone(p_order #>> '{contact,phone}');
  v_name text := btrim(coalesce(p_order #>> '{contact,name}', ''));
  v_email text := nullif(btrim(coalesce(p_order #>> '{contact,email}', '')), '');
  v_address jsonb := p_order -> 'address';
  v_promo_code text := nullif(btrim(coalesce(p_order ->> 'promo_code', '')), '');
  v_voucher_code text := nullif(btrim(coalesce(p_order ->> 'voucher_code', '')), '');
  v_subtotal numeric(12,2) := (p_order ->> 'subtotal')::numeric;
  v_promo numeric(12,2) := coalesce((p_order ->> 'promo_discount')::numeric, 0);
  v_shipping numeric(12,2) := coalesce((p_order ->> 'shipping')::numeric, 0);
  v_voucher_applied numeric(12,2) := coalesce((p_order ->> 'voucher_applied')::numeric, 0);
  v_credit numeric(12,2) := coalesce((p_order ->> 'credit_applied')::numeric, 0);
  v_gateway numeric(12,2) := (p_order ->> 'gateway_amount')::numeric;
  v_cust int;
  v_verified boolean := false;
  v_balance numeric;
  v_disc public.discounts;
  v_voucher public.vouchers;
  v_due numeric(12,2);
  v_goods numeric(12,2);
  v_nongw numeric(12,2);
  v_sum_sub numeric(12,2) := 0;
  v_sum_promo numeric(12,2) := 0;
  v_sum_credit numeric(12,2) := 0;
  v_line record;
  v_var record;
  v_lines jsonb := '[]'::jsonb;
  v_pin text := regexp_replace(coalesce(v_address ->> 'pincode', ''), '\D', '', 'g');
  v_fulfilment text := coalesce(nullif(btrim(coalesce(p_order ->> 'fulfilment', '')), ''), 'ship');
  v_holder text := nullif(btrim(coalesce(p_order ->> 'holder_key', '')), '');
  v_hold record;
  v_stock int;
begin
  if not coalesce((select s.checkout_live from public.storefront_settings s where s.id = 1), false) then
    raise exception 'checkout is not live' using errcode = '42501';
  end if;

  if v_attempt is not null then
    -- serialise concurrent retries of the same checkout attempt
    perform pg_advisory_xact_lock(hashtextextended('online_order_create:' || v_attempt::text, 0));
    select * into v_existing from public.orders o where o.attempt_key = v_attempt;
    if found then
      return query select v_existing.id, v_existing.order_ref, false;
      return;
    end if;
  end if;

  -- contact / address
  if v_phone is null then raise exception 'invalid phone'; end if;
  if v_name = '' then raise exception 'name is required'; end if;
  if v_fulfilment not in ('ship', 'pickup') then raise exception 'bad fulfilment %', v_fulfilment; end if;
  if v_address is null or jsonb_typeof(v_address) <> 'object' then raise exception 'address is required'; end if;
  -- Pickup orders carry only the contact; nothing is delivered to an address.
  if v_fulfilment = 'ship' and v_pin !~ '^[1-9][0-9]{5}$' then raise exception 'invalid pincode %', v_pin; end if;
  if v_promo_code is not null and v_voucher_code is not null then raise exception 'only one code per order'; end if;
  if v_holder is not null and v_holder !~ '^[ug]:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'bad holder key';
  end if;
  if v_subtotal is null or v_gateway is null then raise exception 'subtotal and gateway_amount are required'; end if;

  -- identity (R8): only a verified auth user unlocks credit / owned vouchers
  if p_auth_user is not null then
    select c.customerid into v_cust from public.customers c where c.auth_user_id = p_auth_user;
    v_verified := found;
  end if;
  if not v_verified then
    select c.customerid into v_cust from public.customers c where c.phone = v_phone order by c.customerid limit 1;
    if not found then
      insert into public.customers (first_name, last_name, phone, email, customer_ulid, is_guest)
      values (left(split_part(v_name, ' ', 1), 50),
              nullif(left(btrim(substr(v_name, length(split_part(v_name, ' ', 1)) + 1)), 50), ''),
              v_phone, left(v_email, 100), left(replace(gen_random_uuid()::text, '-', ''), 26), true)
      returning customerid into v_cust;
    end if;
  end if;

  -- lines: price from the database, shares from the quote
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'order has no items';
  end if;
  for v_line in
    select x.ord::int as line_no, (x.e ->> 'variant_id')::uuid as variant_id, (x.e ->> 'qty')::int as qty,
           (x.e ->> 'unit_price')::numeric as unit_price,
           coalesce((x.e ->> 'promo_share')::numeric, 0) as promo_share,
           coalesce((x.e ->> 'credit_part')::numeric, 0) as credit_part
      from jsonb_array_elements(p_items) with ordinality as x(e, ord)
  loop
    if v_line.qty is null or v_line.qty <= 0 then raise exception 'line %: bad qty', v_line.line_no; end if;
    select psc.productid, psc.size, psc.color,
           coalesce(nullif(btrim(p.display_title), ''), p.name) as name, p.retailprice, p.categoryid, c.name as category_name
      into v_var
      from public.productsizecolors psc
      join public.products p on p.productid = psc.productid
      left join public.categories c on c.categoryid = p.categoryid
     where psc.variantid = v_line.variant_id;
    if not found then raise exception 'line %: variant % not found', v_line.line_no, v_line.variant_id; end if;
    if v_line.unit_price is distinct from v_var.retailprice then
      raise exception 'line %: price changed (% vs %)', v_line.line_no, v_line.unit_price, v_var.retailprice;
    end if;
    if v_line.promo_share < 0 or v_line.promo_share > v_line.unit_price * v_line.qty then
      raise exception 'line %: bad promo share', v_line.line_no;
    end if;
    if v_line.credit_part < 0 or v_line.credit_part > v_line.unit_price * v_line.qty - v_line.promo_share then
      raise exception 'line %: bad credit part', v_line.line_no;
    end if;
    v_sum_sub := v_sum_sub + v_line.unit_price * v_line.qty;
    v_sum_promo := v_sum_promo + v_line.promo_share;
    v_sum_credit := v_sum_credit + v_line.credit_part;
    v_lines := v_lines || jsonb_build_object('line_no', v_line.line_no, 'variant_id', v_line.variant_id,
      'productid', v_var.productid, 'name', v_var.name, 'size', v_var.size, 'color', v_var.color,
      'category_id', v_var.categoryid, 'category_name', v_var.category_name,
      'unit_price', v_line.unit_price, 'qty', v_line.qty, 'promo_share', v_line.promo_share,
      'credit_part', v_line.credit_part);
  end loop;

  if v_sum_sub <> v_subtotal then raise exception 'subtotal mismatch (% vs %)', v_subtotal, v_sum_sub; end if;
  if v_sum_promo <> v_promo then raise exception 'promo shares do not sum to promo_discount'; end if;

  -- promo
  if v_promo_code is not null then
    select * into v_disc from public.discounts d where d.code = v_promo_code;
    if not found or not public._promo_usable_online(v_disc) then raise exception 'code not valid'; end if;
    if public._promo_value(v_disc, v_subtotal) <> v_promo then
      raise exception 'promo discount mismatch (% vs %)', v_promo, public._promo_value(v_disc, v_subtotal);
    end if;
    if coalesce(v_disc.once_per_customer, false) and exists (
         select 1 from public.discount_usage du where du.code = v_disc.code and du.customerid = v_cust) then
      raise exception 'code not valid';
    end if;
  elsif v_promo <> 0 then
    raise exception 'promo discount without a code';
  end if;

  -- shipping rule (spec §7): free at >= 5000, else courier rate rounded to 10, or flat 99
  v_goods := v_subtotal - v_promo;
  if v_fulfilment = 'pickup' then
    if v_shipping <> 0 then raise exception 'shipping must be free for store pickup'; end if;
  elsif v_goods >= 5000 then
    if v_shipping <> 0 then raise exception 'shipping must be free at or above 5000'; end if;
  elsif v_shipping <= 0 or (v_shipping <> 99 and mod(v_shipping, 10) <> 0) then
    raise exception 'bad shipping amount %', v_shipping;
  end if;
  v_due := v_goods + v_shipping;

  -- voucher
  if v_voucher_code is not null then
    select * into v_voucher from public.vouchers vc where vc.voucher_id = v_voucher_code for update;
    if not found or coalesce(v_voucher.redeemed, false) or v_voucher.held_order_id is not null
       or v_voucher.expiry_date < current_date
       or not (v_voucher.source = 'online_refund' or (v_verified and v_voucher.customerid = v_cust)) then
      raise exception 'code not valid';
    end if;
    -- R7: the voucher may stop ₹1 short of covering everything so Cashfree's ₹1 minimum holds
    if v_voucher_applied <> least(v_voucher.value, v_due)
       and not (v_credit = 0 and v_voucher_applied = v_due - 1
                and least(v_voucher.value, v_due) > v_due - 1 and v_voucher.value < v_due) then
      raise exception 'voucher amount mismatch (% vs %)', v_voucher_applied, least(v_voucher.value, v_due);
    end if;
  elsif v_voucher_applied <> 0 then
    raise exception 'voucher amount without a code';
  end if;

  -- store credit
  if v_credit < 0 then raise exception 'bad credit amount'; end if;
  if v_credit > 0 then
    if not v_verified then raise exception 'store credit needs a signed-in customer'; end if;
    select round(coalesce(c.store_credit, 0)::numeric, 2) into v_balance from public.customers c where c.customerid = v_cust;
    if v_credit > v_balance then raise exception 'store credit balance is lower than requested'; end if;
    if v_credit > v_due - v_voucher_applied then raise exception 'credit exceeds amount due'; end if;
  end if;

  if v_gateway <> v_due - v_voucher_applied - v_credit then
    raise exception 'gateway amount mismatch (% vs %)', v_gateway, v_due - v_voucher_applied - v_credit;
  end if;
  if v_gateway > 0 and v_gateway < 1 and v_voucher_applied + v_credit > 0 then
    raise exception 'gateway amount must be 0 or at least 1.00';
  end if;
  v_nongw := v_voucher_applied + v_credit;
  if v_sum_credit <> least(v_nongw, v_goods) then
    raise exception 'credit parts must sum to % (got %)', least(v_nongw, v_goods), v_sum_credit;
  end if;

  insert into public.orders (attempt_key, customerid, auth_user_id, identity_verified, contact_name,
      contact_phone, contact_email, address, subtotal, promo_discount, shipping, shipping_credit_part,
      shipping_gateway_part, voucher_applied, credit_applied, gateway_amount, promo_code, voucher_code,
      quoted_courier_id, access_token_hash, fulfilment)
  values (v_attempt, v_cust, case when v_verified then p_auth_user end, v_verified, v_name,
      v_phone, v_email, v_address, v_subtotal, v_promo, v_shipping, v_nongw - v_sum_credit,
      v_shipping - (v_nongw - v_sum_credit), v_voucher_applied, v_credit, v_gateway, v_promo_code,
      v_voucher_code, nullif(p_order ->> 'quoted_courier_id', '')::int,
      nullif(lower(p_order ->> 'access_token_hash'), ''), v_fulfilment)
  returning * into v_order;

  insert into public.order_items (order_id, line_no, variantid, productid, product_name, size, color,
      category_id, category_name, unit_price, qty, promo_share, paid_value, credit_part, gateway_part)
  select v_order.id, (l ->> 'line_no')::int, (l ->> 'variant_id')::uuid, l ->> 'productid', l ->> 'name',
         l ->> 'size', l ->> 'color', l ->> 'category_id', l ->> 'category_name',
         (l ->> 'unit_price')::numeric, (l ->> 'qty')::int, (l ->> 'promo_share')::numeric,
         (l ->> 'unit_price')::numeric * (l ->> 'qty')::int - (l ->> 'promo_share')::numeric,
         (l ->> 'credit_part')::numeric,
         (l ->> 'unit_price')::numeric * (l ->> 'qty')::int - (l ->> 'promo_share')::numeric - (l ->> 'credit_part')::numeric
    from jsonb_array_elements(v_lines) l;

  -- stock holds: the shopper's cart holds become this order's holds until payment settles.
  -- Variant rows are locked in variantid order, as confirm_payment does (no deadlocks).
  v_holder := coalesce(v_holder, 'o:' || v_order.id);
  for v_hold in
    select (l ->> 'variant_id')::uuid as variant_id, sum((l ->> 'qty')::int)::int as qty
      from jsonb_array_elements(v_lines) l group by 1 order by 1
  loop
    select floor(greatest(psc.stock, 0))::int into v_stock
      from public.productsizecolors psc where psc.variantid = v_hold.variant_id for update;
    if v_stock - public._stock_held_by_others(v_hold.variant_id, v_holder) < v_hold.qty then
      raise exception 'out of stock: variant %', v_hold.variant_id;
    end if;
    delete from public.stock_holds h
     where h.holder_key = v_holder and h.variant_id = v_hold.variant_id and h.order_id is null;
    -- 45 min: Cashfree's 30-min payment window plus the 10-min expiry sweep.
    insert into public.stock_holds (variant_id, holder_key, qty, expires_at, order_id)
    values (v_hold.variant_id, v_holder, v_hold.qty, now() + interval '45 minutes', v_order.id);
  end loop;

  -- holds
  if v_credit > 0 then
    perform public._store_credit_apply(v_cust, -v_credit, 'hold', v_order.id::text, 'online', 'order');
  end if;
  if v_voucher_code is not null then
    update public.vouchers set held_order_id = v_order.id where voucher_id = v_voucher_code;
  end if;
  if v_promo_code is not null and (coalesce(v_disc.once_per_customer, false) or coalesce(v_disc.single_use, false)) then
    begin
      if coalesce(v_disc.once_per_customer, false) then
        insert into public.promo_reservations (code, identity_key, order_id) values (v_promo_code, 'p:' || v_phone, v_order.id);
        if v_verified then
          insert into public.promo_reservations (code, identity_key, order_id) values (v_promo_code, 'c:' || v_cust, v_order.id);
        end if;
      end if;
      -- single_use: one 'once' row per code, so a second order conflicts while the first is held or used
      if coalesce(v_disc.single_use, false) then
        insert into public.promo_reservations (code, identity_key, order_id) values (v_promo_code, 'once', v_order.id);
      end if;
    exception when unique_violation then
      raise exception 'code not valid' using errcode = 'P0001';
    end;
  end if;

  perform public._online_event(v_order.id, 'created', null, 'pending_payment', p_auth_user,
    jsonb_build_object('gateway_amount', v_gateway, 'credit', v_credit, 'voucher', v_voucher_applied,
                       'promo_code', v_promo_code, 'verified', v_verified, 'fulfilment', v_fulfilment));
  return query select v_order.id, v_order.order_ref, true;
end;
$function$;

-- online_code_check: live definition verbatim plus the single_use held/used check.
CREATE OR REPLACE FUNCTION public.online_code_check(p_code text, p_phone text, p_auth_user uuid, p_ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_code text := btrim(coalesce(p_code, ''));
  v_phone text := public._normalize_phone(p_phone);
  v_cust int;
  v_keys text[];
  v_voucher public.vouchers;
  v_disc public.discounts;
begin
  if p_auth_user is not null then
    select c.customerid into v_cust from public.customers c where c.auth_user_id = p_auth_user;
  end if;
  v_keys := array_remove(array[
    case when coalesce(p_ip_hash, '') <> '' then 'ip:' || p_ip_hash end,
    case when v_phone is not null then 'p:' || v_phone end,
    case when v_cust is not null then 'c:' || v_cust end], null);

  if exists (select 1 from public.code_attempts a
              where a.scope = 'code' and a.key = any (v_keys) and not a.success
                and a.created_at > now() - interval '1 hour'
              group by a.key having count(*) >= 10) then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  if v_code <> '' then
    select * into v_voucher from public.vouchers vc where vc.voucher_id = v_code;
    if found and coalesce(v_voucher.redeemed, false) = false and v_voucher.held_order_id is null
       and v_voucher.expiry_date >= current_date
       and (v_voucher.source = 'online_refund' or (v_cust is not null and v_voucher.customerid = v_cust)) then
      insert into public.code_attempts (scope, key, success) select 'code', k, true from unnest(v_keys) k;
      return jsonb_build_object('status', 'ok', 'kind', 'voucher', 'code', v_voucher.voucher_id,
        'value', v_voucher.value, 'expiry', v_voucher.expiry_date);
    end if;

    select * into v_disc from public.discounts d where d.code = v_code;
    if found and public._promo_usable_online(v_disc)
       and not (coalesce(v_disc.once_per_customer, false) and (
         exists (select 1 from public.discount_usage du join public.customers c on c.customerid = du.customerid
                  where du.code = v_disc.code
                    and (c.customerid = v_cust or (v_phone is not null and c.phone = v_phone)))
         or exists (select 1 from public.promo_reservations pr
                     where pr.code = v_disc.code and pr.status in ('held', 'used')
                       and pr.identity_key = any (v_keys))))
       and not (coalesce(v_disc.single_use, false) and exists (
         select 1 from public.promo_reservations pr
          where pr.code = v_disc.code and pr.status in ('held', 'used'))) then
      insert into public.code_attempts (scope, key, success) select 'code', k, true from unnest(v_keys) k;
      return jsonb_build_object('status', 'ok', 'kind', 'promo', 'code', v_disc.code, 'type', v_disc.type,
        'value', v_disc.value, 'max_discount', v_disc.max_discount, 'min_total', v_disc.min_total,
        'rules', v_disc.rules);
    end if;
  end if;

  insert into public.code_attempts (scope, key, success) select 'code', k, false from unnest(v_keys) k;
  return jsonb_build_object('status', 'invalid');
end;
$function$;

-- discounts.id is "generated always as identity" (schema/discounts.sql, test_harness/bootstrap.sql;
-- information_schema shows identity columns with column_default null), so the insert omits id.
create or replace function public.online_order_gift_code(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- no 0/O/1/I/L: the code is read off an email and typed by hand
  c_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  c_max_tries constant int := 10;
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
      values (v_code, 'percentage', 10, null, 5000, false, false,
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
$$;

revoke all on function public.online_order_gift_code(uuid) from public, anon, authenticated;
grant execute on function public.online_order_gift_code(uuid) to service_role;

-- Last piece: online_order_confirm_payment locks the variant row, calls
-- _stock_apply(it.variantid, -v_take), then `update order_items set stock_taken = v_take`, so
-- inside this trigger the variant's stock is already the after-sale stock. A trigger avoids
-- redefining that long payment function. The other writers of stock_taken (send back, rebook)
-- only lower it or reset it on a line that already took stock, so they never go from 0 to > 0
-- on a line whose last_piece is still unset; `old.last_piece is null` keeps the payment-time
-- answer even if one ever did.
create or replace function public._order_item_last_piece()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.last_piece := coalesce((select psc.stock from public.productsizecolors psc where psc.variantid = new.variantid), 0) <= 0;
  return new;
end;
$$;

revoke all on function public._order_item_last_piece() from public, anon, authenticated;

drop trigger if exists order_items_last_piece on public.order_items;
create trigger order_items_last_piece
  before update of stock_taken on public.order_items
  for each row
  when (old.stock_taken = 0 and new.stock_taken > 0 and old.last_piece is null)
  execute function public._order_item_last_piece();
