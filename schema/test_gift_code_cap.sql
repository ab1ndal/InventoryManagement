-- Tests for schema/migration_gift_code_cap.sql (gift codes capped at Rs 1,000).
-- Fixture helpers copied from schema/test_online_orders_gift_code.sql.
-- Run locally: the file list in test_online_orders_gift_code.sql, then
--   schema/migration_gift_code_cap.sql schema/test_gift_code_cap.sql
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ---------- fixture helpers (pg_temp: vanish with the session) ----------
create function pg_temp.go_live() returns void language sql as $$
  update public.storefront_settings set checkout_live = true where id = 1;
$$;

create function pg_temp.mk_variant(p_price numeric, p_stock numeric, p_cat text default 'Kurti')
returns uuid language plpgsql as $$
declare
  v uuid := gen_random_uuid();
  pid text := 'T' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
begin
  insert into public.categories (categoryid, name) values (left(p_cat, 10), p_cat) on conflict do nothing;
  insert into public.products (productid, name, categoryid, purchaseprice, retailprice)
  values (pid, 'Test ' || p_cat, left(p_cat, 10), p_price / 2, p_price);
  insert into public.productsizecolors (productid, size, color, stock, variantid) values (pid, 'M', 'Red', p_stock, v);
  return v;
end $$;

-- Builds a quote the way the edge function would (greedy shares, which satisfy the
-- same invariants) and calls online_order_create.
-- p_lines: [{v: variant uuid, qty}]; p_opt: {phone, promo_code, voucher_code, credit, shipping,
-- attempt_key, token_hash, fulfilment, address}. Pickup defaults to ₹0 shipping and a contact-only address.
create function pg_temp.mk_order(p_lines jsonb, p_opt jsonb default '{}'::jsonb)
returns table (order_id uuid, order_ref text, created boolean) language plpgsql as $$
declare
  l record;
  d public.discounts;
  v_items jsonb := '[]'::jsonb;
  v_sub numeric := 0; v_promo numeric := 0; v_ship numeric; v_due numeric; v_goods numeric;
  v_vouch numeric := 0; v_credit numeric := coalesce((p_opt ->> 'credit')::numeric, 0);
  v_rem_p numeric; v_rem_c numeric; v_p numeric; v_c numeric; v_val numeric;
begin
  for l in select (e ->> 'v')::uuid as v, (e ->> 'qty')::int as q, p.retailprice as price
             from jsonb_array_elements(p_lines) e
             join public.productsizecolors psc on psc.variantid = (e ->> 'v')::uuid
             join public.products p on p.productid = psc.productid loop
    v_sub := v_sub + l.price * l.q;
  end loop;
  if p_opt ? 'promo_code' then
    select * into d from public.discounts where code = p_opt ->> 'promo_code';
    v_promo := public._promo_value(d, v_sub);
  end if;
  v_goods := v_sub - v_promo;
  v_ship := coalesce((p_opt ->> 'shipping')::numeric,
                     case when v_goods >= 5000 or p_opt ->> 'fulfilment' = 'pickup' then 0 else 99 end);
  v_due := v_goods + v_ship;
  if p_opt ? 'voucher_code' then
    select least(value, v_due) into v_vouch from public.vouchers where voucher_id = p_opt ->> 'voucher_code';
  end if;
  if p_opt ? 'voucher_applied' then v_vouch := (p_opt ->> 'voucher_applied')::numeric; end if;
  v_rem_p := v_promo;
  v_rem_c := least(v_vouch + v_credit, v_goods);
  for l in select (e ->> 'v')::uuid as v, (e ->> 'qty')::int as q, p.retailprice as price
             from jsonb_array_elements(p_lines) e
             join public.productsizecolors psc on psc.variantid = (e ->> 'v')::uuid
             join public.products p on p.productid = psc.productid loop
    v_val := l.price * l.q;
    v_p := least(v_rem_p, v_val); v_rem_p := v_rem_p - v_p;
    v_c := least(v_rem_c, v_val - v_p); v_rem_c := v_rem_c - v_c;
    v_items := v_items || jsonb_build_object('variant_id', l.v, 'qty', l.q, 'unit_price', l.price,
                                             'promo_share', v_p, 'credit_part', v_c);
  end loop;
  return query select * from public.online_order_create(
    jsonb_build_object(
      'attempt_key', p_opt ->> 'attempt_key',
      'contact', jsonb_build_object('name', 'Test Shopper', 'phone', coalesce(p_opt ->> 'phone', '+919800000001'),
                                    'email', 'shopper@example.com'),
      'address', coalesce(p_opt -> 'address', case when p_opt ->> 'fulfilment' = 'pickup'
        then jsonb_build_object('name', 'Test Shopper', 'phone', '+919800000001')
        else jsonb_build_object('line1', '1 Test Road', 'city', 'Ghaziabad', 'state', 'Uttar Pradesh', 'pincode', '201001') end),
      'fulfilment', p_opt ->> 'fulfilment',
      'promo_code', p_opt ->> 'promo_code', 'voucher_code', p_opt ->> 'voucher_code',
      'subtotal', v_sub, 'promo_discount', v_promo, 'shipping', v_ship, 'voucher_applied', v_vouch,
      'credit_applied', v_credit, 'gateway_amount', v_due - v_vouch - v_credit,
      'access_token_hash', p_opt ->> 'token_hash'),
    v_items, (p_opt ->> 'auth_user')::uuid);
end $$;

create function pg_temp.gw(p_ref text) returns numeric language sql as $$
  select gateway_amount from public.orders where order_ref = p_ref
$$;

create function pg_temp.pay(p_ref text) returns jsonb language sql as $$
  select public.online_order_confirm_payment(p_ref, 'cfpay_' || p_ref, pg_temp.gw(p_ref), 'INR')
$$;

create function pg_temp.stock(p_v uuid) returns numeric language sql as $$
  select stock from public.productsizecolors where variantid = p_v
$$;

create function pg_temp.promo(p_code text, p_single_use boolean) returns void language sql as $$
  insert into public.discounts (code, type, value, max_discount, min_total, storefront_redeemable, single_use,
                                start_date, end_date)
  values (p_code, 'percentage', 10, null, 5000, true, p_single_use,
          (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 60);
$$;

create function pg_temp.check_code(p_code text, p_phone text) returns text language sql as $$
  select public.online_code_check(p_code, p_phone, null, 'ip' || gen_random_uuid())->>'status'
$$;

-- A paid ship order of one variant, then marked delivered (the gift code's precondition).
create function pg_temp.delivered(p_name text) returns uuid language plpgsql as $$
declare
  r record;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', pg_temp.mk_variant(1000, 5), 'qty', 1)));
  perform pg_temp.pay(r.order_ref);
  update public.orders set status = 'delivered', delivered_at = now(), contact_name = p_name where id = r.order_id;
  return r.order_id;
end $$;

-- ---------- 1. a new gift code is 10% capped at Rs 1,000 ----------
begin;
do $$
declare
  j jsonb;
  d public.discounts;
begin
  j := public.online_order_gift_code(pg_temp.delivered('asha gupta'));
  select * into d from public.discounts where code = j ->> 'code';
  assert d.type = 'percentage' and d.value = 10 and d.max_discount = 1000 and d.min_total = 5000, 'amounts';
  assert public._promo_value(d, 4999) = 0, 'below Rs 5,000 nothing';
  assert public._promo_value(d, 6000) = 600, '10% under the cap';
  assert public._promo_value(d, 10000) = 1000, 'exactly the cap';
  assert public._promo_value(d, 25000) = 1000, 'capped at Rs 1,000';
  assert d.active and d.storefront_redeemable and d.single_use, 'online single use';
end $$;
rollback;

-- ---------- 2. a code issued before the cap keeps its terms ----------
begin;
do $$
declare
  p uuid := pg_temp.delivered('bina rao');
  d public.discounts;
begin
  insert into public.discounts (code, type, value, max_discount, min_total, storefront_redeemable, single_use,
                                start_date, end_date)
  values ('BINA-OLD2', 'percentage', 10, null, 5000, true, true,
          (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 60);
  update public.orders set gift_code = 'BINA-OLD2' where id = p;
  assert public.online_order_gift_code(p) ->> 'code' = 'BINA-OLD2', 'same code returned';
  select * into d from public.discounts where code = 'BINA-OLD2';
  assert d.max_discount is null and public._promo_value(d, 25000) = 2500, 'old code uncapped';
end $$;
rollback;
