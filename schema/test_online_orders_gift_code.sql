-- Tests for schema/migration_online_orders_gift_code.sql (thank-you gift code after delivery,
-- single-use promo codes at online checkout, order_items.last_piece). Each test is
-- `begin; do $$ ... $$; rollback;`.
-- Run locally:
--   scripts/test-db.sh up
--   scripts/test-db.sh sql schema/migration_atomic_shared_writes.sql \
--     schema/migration_online_orders.sql schema/migration_online_orders_r7.sql \
--     schema/migration_online_orders_any_state.sql \
--     schema/migration_online_orders_refunds.sql schema/migration_online_orders_ship.sql \
--     schema/migration_online_orders_rebook.sql schema/migration_online_returns.sql \
--     schema/migration_online_orders_pickup.sql schema/migration_online_orders_porter.sql \
--     schema/migration_online_orders_holds.sql schema/migration_online_orders_hold_cap.sql \
--     schema/migration_online_orders_manual_stages.sql \
--     schema/migration_online_orders_customer_tracking.sql \
--     schema/migration_online_orders_manual_tracking.sql \
--     schema/migration_order_public_json_product_code.sql \
--     schema/migration_online_orders_ship_decision.sql \
--     schema/migration_product_titles.sql schema/migration_order_item_customer_title.sql \
--     schema/migration_online_orders_gift_code.sql schema/test_online_orders_gift_code.sql
--   scripts/test-db.sh down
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

-- ---------- 1. gift code: issued once, fields, refusals ----------
begin;
do $$
declare
  r record;
  p uuid;
  j jsonb;
  j2 jsonb;
  d public.discounts;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', pg_temp.mk_variant(1000, 5), 'qty', 1)));
  begin
    perform public.online_order_gift_code(r.order_id);
    assert false, 'pending order must be refused';
  exception when raise_exception then
    assert sqlerrm like '%is not delivered (status pending_payment)%', sqlerrm;
  end;
  perform pg_temp.pay(r.order_ref);
  begin
    perform public.online_order_gift_code(r.order_id);
    assert false, 'paid order must be refused';
  exception when raise_exception then
    assert sqlerrm like '%is not delivered (status paid)%', sqlerrm;
  end;
  begin
    perform public.online_order_gift_code(gen_random_uuid());
    assert false, 'missing order must be refused';
  exception when raise_exception then
    assert sqlerrm like 'order % not found', sqlerrm;
  end;
  assert (select gift_code from public.orders where id = r.order_id) is null, 'no code on refusal';

  p := pg_temp.delivered('piyush kumar');
  j := public.online_order_gift_code(p);
  assert j ->> 'code' ~ '^PIYUSH-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$', j::text;
  assert j ->> 'valid_till' = to_char(v_today + 60, 'YYYY-MM-DD'), j::text;
  j2 := public.online_order_gift_code(p);
  assert j2 = j, 'second call returns the same code: ' || j2::text;
  assert (select gift_code from public.orders where id = p) = j ->> 'code', 'order keeps the code';
  assert (select count(*) from public.discounts where code like 'PIYUSH-%') = 1, 'one discount row';
  assert (select count(*) from public.order_events where order_id = p and kind = 'gift_code'
            and from_status = 'delivered' and to_status = 'delivered' and data ->> 'code' = j ->> 'code') = 1,
    'one gift_code event';

  select * into d from public.discounts where code = j ->> 'code';
  assert d.type = 'percentage' and d.value = 10 and d.max_discount is null and d.min_total = 5000, 'amounts';
  assert d.once_per_customer = false and d.exclusive = false and d.auto_apply = false, 'flags';
  assert d.active and d.storefront_redeemable and d.single_use, 'online single use';
  assert d.category is null and d.product_ids is null and d.rules is null, 'no scope';
  assert d.start_date::date = v_today and d.end_date::date = v_today + 60, 'dates';
  assert public._promo_usable_online(d), 'usable online today';
  assert public._promo_value(d, 4999) = 0 and public._promo_value(d, 20000) = 2000, 'min 5000, no cap';
  assert pg_temp.check_code(j ->> 'code', '+919811111111') = 'ok', 'checks ok before use';
end $$;
rollback;

-- ---------- 2. gift code: name part ----------
begin;
do $$
declare
  j jsonb;
begin
  j := public.online_order_gift_code(pg_temp.delivered('  '));
  assert j ->> 'code' ~ '^GIFT-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$', 'blank: ' || j::text;
  j := public.online_order_gift_code(pg_temp.delivered('श्री राम'));
  assert j ->> 'code' ~ '^GIFT-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$', 'devanagari: ' || j::text;
  j := public.online_order_gift_code(pg_temp.delivered('A. Sharma'));
  assert j ->> 'code' ~ '^GIFT-', 'one letter: ' || j::text;
  j := public.online_order_gift_code(pg_temp.delivered(E'\t Maximilianus-Alexander Smith'));
  assert j ->> 'code' ~ '^MAXIMILIAN-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$', 'truncated to 10: ' || j::text;
  j := public.online_order_gift_code(pg_temp.delivered('o''brien'));
  assert j ->> 'code' ~ '^OBRIEN-', 'punctuation dropped: ' || j::text;
  assert (select bool_and(code ~ '^[A-Z]{2,10}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$')
            from public.discounts where single_use), 'every code matches the format';
end $$;
rollback;

-- ---------- 3. gift code: privileges ----------
begin;
do $$
begin
  assert not has_function_privilege('anon', 'public.online_order_gift_code(uuid)', 'execute'), 'anon';
  assert not has_function_privilege('authenticated', 'public.online_order_gift_code(uuid)', 'execute'), 'authenticated';
  assert has_function_privilege('service_role', 'public.online_order_gift_code(uuid)', 'execute'), 'service_role';
end $$;
rollback;

-- ---------- 4. single use: one order at a time, freed on expiry, gone once paid ----------
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(6000, 10);
  a record;
  c record;
  res jsonb;
begin
  perform pg_temp.go_live();
  perform pg_temp.promo('ONCE-AB23', true);
  assert pg_temp.check_code('ONCE-AB23', '+919822222222') = 'ok', 'fresh code ok';

  select * into a from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    '{"phone":"+919811111111","promo_code":"ONCE-AB23"}');
  assert (select promo_discount from public.orders where id = a.order_id) = 600, '10% of 6000';
  assert (select count(*) from public.promo_reservations
           where code = 'ONCE-AB23' and identity_key = 'once' and status = 'held' and order_id = a.order_id) = 1,
    'once row held';
  assert pg_temp.check_code('ONCE-AB23', '+919822222222') = 'invalid', 'held: other shopper sees invalid';
  assert pg_temp.check_code('ONCE-AB23', '+919811111111') = 'invalid', 'held: same shopper sees invalid';
  begin
    perform pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
      '{"phone":"+919822222222","promo_code":"ONCE-AB23"}');
    assert false, 'second order while held must fail';
  exception when raise_exception then
    assert sqlerrm = 'code not valid', sqlerrm;
  end;

  -- the expiry path frees it
  perform public.online_order_fail(a.order_ref, 'expired', 'timeout');
  assert (select status from public.promo_reservations where order_id = a.order_id) = 'released', 'released';
  assert pg_temp.check_code('ONCE-AB23', '+919822222222') = 'ok', 'free again after expiry';

  -- another shopper uses it and pays: gone for good
  select * into c from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    '{"phone":"+919822222222","promo_code":"ONCE-AB23"}');
  res := pg_temp.pay(c.order_ref);
  assert res ->> 'result' = 'confirmed', res::text;
  assert (select status from public.promo_reservations where order_id = c.order_id and identity_key = 'once') = 'used', 'used';
  assert pg_temp.check_code('ONCE-AB23', '+919833333333') = 'invalid', 'used: invalid';
  begin
    perform pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
      '{"phone":"+919833333333","promo_code":"ONCE-AB23"}');
    assert false, 'order after use must fail';
  exception when raise_exception then
    assert sqlerrm = 'code not valid', sqlerrm;
  end;

  -- the expired first order paying late cannot re-take the code: refund
  res := public.online_order_confirm_payment(a.order_ref, 'cfpay_late_' || a.order_ref, pg_temp.gw(a.order_ref), 'INR');
  assert res ->> 'result' = 'refund_required' and res ->> 'reason' = 'holds_unavailable', res::text;
  assert (select status from public.orders where id = a.order_id) = 'expired', 'late order stays expired';
end $$;
rollback;

-- ---------- 5. single use + once per customer together; a normal promo is unchanged ----------
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(6000, 10);
  a record;
  b record;
begin
  perform pg_temp.go_live();
  -- normal storefront promo: many orders at once, still checks ok
  perform pg_temp.promo('MANY10', false);
  select * into a from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    '{"phone":"+919844444444","promo_code":"MANY10"}');
  select * into b from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    '{"phone":"+919855555555","promo_code":"MANY10"}');
  assert a.created and b.created, 'both orders created';
  assert not exists (select 1 from public.promo_reservations where code = 'MANY10'), 'no reservations';
  assert pg_temp.check_code('MANY10', '+919866666666') = 'ok', 'still ok';

  -- both flags: phone row and the once row
  perform pg_temp.promo('BOTH-AB23', true);
  update public.discounts set once_per_customer = true where code = 'BOTH-AB23';
  select * into a from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    '{"phone":"+919877777777","promo_code":"BOTH-AB23"}');
  assert (select array_agg(identity_key order by identity_key) from public.promo_reservations where order_id = a.order_id)
         = array['once', 'p:+919877777777'], 'both reservations';
end $$;
rollback;

-- ---------- 6. last_piece ----------
begin;
do $$
declare
  v_last uuid := pg_temp.mk_variant(1000, 1);
  v_more uuid := pg_temp.mk_variant(1000, 3);
  v_two uuid := pg_temp.mk_variant(1000, 2);
  a record;
  b record;
  c record;
  u record;
begin
  perform pg_temp.go_live();
  select * into a from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v_last, 'qty', 1)));
  select * into b from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v_more, 'qty', 1)));
  select * into c from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v_two, 'qty', 2)));
  select * into u from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v_more, 'qty', 1)));
  assert (select last_piece from public.order_items where order_id = a.order_id) is null, 'unpaid: null';
  perform pg_temp.pay(a.order_ref);
  perform pg_temp.pay(b.order_ref);
  perform pg_temp.pay(c.order_ref);
  assert pg_temp.stock(v_last) = 0 and pg_temp.stock(v_more) = 2, 'stock taken';
  assert (select last_piece from public.order_items where order_id = a.order_id), 'took the last unit: true';
  assert (select last_piece from public.order_items where order_id = b.order_id) = false, 'stock left: false';
  assert (select last_piece from public.order_items where order_id = c.order_id), 'took the last two: true';
  assert (select last_piece from public.order_items where order_id = u.order_id) is null, 'untouched: null';
  -- set once: a later 0 -> n write does not change the payment-time answer
  update public.order_items set stock_taken = 0 where order_id = b.order_id;
  update public.productsizecolors set stock = 0 where variantid = v_more;
  update public.order_items set stock_taken = 1 where order_id = b.order_id;
  assert (select last_piece from public.order_items where order_id = b.order_id) = false, 'not rewritten';
end $$;
rollback;
