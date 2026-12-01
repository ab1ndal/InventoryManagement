-- Tests for schema/migration_online_orders_ship_decision.sql (Confirm stock, cancel from
-- processed, stable Processed step time). Each test is `begin; do $$ ... $$; rollback;`.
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
--     schema/migration_online_orders_ship_decision.sql schema/test_online_orders_ship_decision.sql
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

-- A paid ship order of one variant (₹99 shipping below ₹5,000); p_avail (when given) is set as the shelf check.
create function pg_temp.paid_ship(p_v uuid, p_qty int, p_avail int default null) returns uuid language plpgsql as $$
declare
  r record;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', p_v, 'qty', p_qty)));
  perform pg_temp.pay(r.order_ref);
  if p_avail is not null then
    perform public.online_order_set_availability(r.order_id, (select id from public.order_items where order_id = r.order_id), p_avail, null);
  end if;
  return r.order_id;
end $$;

-- A paid ship order, shelf checked and processed by hand.
create function pg_temp.processed(p_v uuid, p_qty int, p_avail int, p_courier text default 'porter')
returns uuid language plpgsql as $$
declare
  p uuid := pg_temp.paid_ship(p_v, p_qty, p_avail);
begin
  perform public.online_order_manual_process(p, null, p_courier);
  return p;
end $$;

create function pg_temp.bills(p_order uuid) returns bigint language sql as $$
  select count(*) from public.bills b join public.orders o on b.notes = 'Online order ' || o.order_ref where o.id = p_order
$$;

create function pg_temp.events(p_order uuid, p_kind text) returns bigint language sql as $$
  select count(*) from public.order_events where order_id = p_order and kind = p_kind
$$;

create function pg_temp.status(p_order uuid) returns text language sql as $$
  select status from public.orders where id = p_order
$$;

create function pg_temp.shipping_legs(p_order uuid) returns bigint language sql as $$
  select count(*) from public.order_refund_legs l join public.order_refunds r on r.id = l.refund_id
   where r.order_id = p_order and l.source in ('shipping_credit', 'shipping_gateway')
$$;

-- A Shiprocket order through Confirm stock and the courier booking: packed and billed.
create function pg_temp.packed(p_v uuid, p_qty int) returns uuid language plpgsql as $$
declare
  p uuid := pg_temp.paid_ship(p_v, p_qty, p_qty);
begin
  perform public.online_order_confirm_stock(p, null);
  perform public.online_order_claim(p, 'process', null, 'op-pack');
  perform public.online_order_prepare_process(p, null);
  perform public.online_order_checkpoint(p, 'awb', jsonb_build_object('awb', 'AWB' || left(p::text, 8), 'courier_id', 7, 'courier_name', 'Test Courier'), 'op-pack');
  perform public.online_order_checkpoint(p, 'label', '{"label_url":"https://x/label.pdf"}', 'op-pack');
  perform public.online_order_mark_packed(p, '{}'::jsonb, null, 'op-pack');
  return p;
end $$;

-- A Shiprocket order packed and billed, sent back to paid by a rebook (bill kept, attempt 2).
create function pg_temp.rebooked(p_v uuid, p_qty int) returns uuid language plpgsql as $$
declare
  p uuid := pg_temp.packed(p_v, p_qty);
begin
  perform public.online_order_apply_tracking((select awb from public.orders where id = p), 'shipped',
    '{"shipment_status_id":6,"shipment_status":"SHIPPED"}');
  perform public.online_order_claim(p, 'rebook', null, 'op-rb');
  perform public.online_order_checkpoint(p, 'sr_cancelled', '{}', 'op-rb');
  perform public.online_order_rebook(p, null, 'op-rb', false, 'box back from courier');
  return p;
end $$;

-- Status times, read back from the order's public JSON.
create function pg_temp.times(p_order uuid) returns jsonb language sql as $$
  select public._order_public_json(o) -> 'status_times' from public.orders o where o.id = p_order
$$;

-- Moves one event (by id) to a known instant; everything in a test transaction shares one now().
create function pg_temp.at_id(p_event bigint, p_at timestamptz) returns void language sql as $$
  update public.order_events set created_at = p_at where id = p_event
$$;

create function pg_temp.last_event(p_order uuid) returns bigint language sql as $$
  select max(id) from public.order_events where order_id = p_order
$$;

-- ===================================================================
-- confirm stock
-- ===================================================================

-- confirm_stock_moves_paid_to_processed
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 2, 2);
  j jsonb;
  o public.orders;
  it jsonb;
begin
  perform public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"901","sr_shipment_id":"902"}');
  j := public.online_order_confirm_stock(p, null);
  select * into o from public.orders where id = p;
  assert j ->> 'status' = 'processed' and o.status = 'processed', j::text;
  assert (j ->> 'changed')::boolean and j ->> 'sr_order_id' = '901', 'first call: changed + sr order: ' || j::text;
  assert j -> 'refund_id' = 'null'::jsonb and not (j ->> 'all_unavailable')::boolean, 'nothing refunded';
  assert o.courier is null and o.courier_name is null, 'courier not chosen yet';
  assert o.op_action is null and o.op_key is null and o.process_error is null, 'no op lease';
  assert jsonb_array_length(o.process_plan -> 'shippable_items') = 1, 'plan stored: ' || o.process_plan::text;
  it := o.process_plan -> 'shippable_items' -> 0;
  assert (it ->> 'units')::int = 2 and (it ->> 'paid_value')::numeric = 2000 and it ? 'variant_id' and it ? 'unit_price',
    'full plan item with paid_value: ' || it::text;
  assert not o.process_plan ? 'courier', 'no courier in the plan';
  assert (select count(*) from public.order_events where order_id = p and kind = 'processed'
            and from_status = 'paid' and to_status = 'processed') = 1, 'event paid -> processed';
  assert o.bill_id is null and pg_temp.bills(p) = 0, 'no bill yet';
  assert (select shipped_qty from public.order_items where order_id = p) = 0, 'nothing shipped yet';
end $$;
rollback;

-- confirm_stock_requires_availability
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  r record;
  p uuid;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1),
                                                          jsonb_build_object('v', pg_temp.mk_variant(500, 5), 'qty', 1)));
  perform pg_temp.pay(r.order_ref);
  p := r.order_id;
  perform public.online_order_set_availability(p, (select id from public.order_items where order_id = p and line_no = 1), 1, null);
  begin
    perform public.online_order_confirm_stock(p, null);
    assert false, 'one line unchecked must raise';
  exception when raise_exception then
    assert sqlerrm like 'availability not set%', sqlerrm;
  end;
  assert pg_temp.status(p) = 'paid' and (select process_plan from public.orders where id = p) is null, 'nothing written';
end $$;
rollback;

-- confirm_stock_partial_refund
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 2, 1);
  j jsonb;
  o public.orders;
begin
  j := public.online_order_confirm_stock(p, null);
  select * into o from public.orders where id = p;
  assert o.status = 'processed' and j -> 'refund_id' <> 'null'::jsonb, j::text;
  assert (select reason = 'unavailable' and units = 1 from public.order_refunds where id = (j ->> 'refund_id')::uuid),
    'refund for the missing unit';
  assert (o.process_plan -> 'shippable_items' -> 0 ->> 'units')::int = 1, 'plan ships the available unit only';
  assert (o.process_plan -> 'shippable_items' -> 0 ->> 'paid_value')::numeric = 1000, 'paid_value net of the refund';
  assert o.process_plan ->> 'refund_id' = j ->> 'refund_id', 'plan carries the refund';
end $$;
rollback;

-- confirm_stock_all_unavailable_cancels
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 1, 0);
  j jsonb;
begin
  perform public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"911","sr_shipment_id":"912"}');
  j := public.online_order_confirm_stock(p, null);
  assert j ->> 'status' = 'cancelled' and (j ->> 'all_unavailable')::boolean and (j ->> 'changed')::boolean, j::text;
  assert j ->> 'sr_order_id' = '911', 'edge cancels the Shiprocket order';
  assert pg_temp.status(p) = 'cancelled', 'order cancelled';
  assert (select reason = 'unavailable' from public.order_refunds where id = (j ->> 'refund_id')::uuid), 'unavailable refund';
  assert pg_temp.shipping_legs(p) > 0, 'shipping refunded when nothing ships';
  assert (select count(*) from public.order_events where order_id = p and kind = 'cancelled'
            and from_status = 'paid' and to_status = 'cancelled') = 1, 'event paid -> cancelled';
end $$;
rollback;

-- confirm_stock_repeat_is_noop
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 2, 1);
  j jsonb;
  j2 jsonb;
begin
  perform public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"921","sr_shipment_id":"922"}');
  j := public.online_order_confirm_stock(p, null);
  j2 := public.online_order_confirm_stock(p, null);
  assert not (j2 ->> 'changed')::boolean, 'repeat: changed=false: ' || j2::text;
  assert j2 ->> 'refund_id' = j ->> 'refund_id' and j2 ->> 'status' = 'processed', 'same refund: ' || j2::text;
  assert j2 -> 'sr_order_id' = 'null'::jsonb, 'repeat: no second Shiprocket cancel';
  assert (select count(*) from public.order_refunds where order_id = p) = 1, 'one refund';
  assert pg_temp.events(p, 'processed') = 1, 'one event';
end $$;
rollback;

-- confirm_stock_all_unavailable_repeat_returns_stored
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 1, 0);
  q uuid;
  j jsonb;
  j2 jsonb;
begin
  perform public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"931","sr_shipment_id":"932"}');
  j := public.online_order_confirm_stock(p, null);
  j2 := public.online_order_confirm_stock(p, null);
  assert j2 ->> 'status' = 'cancelled' and (j2 ->> 'all_unavailable')::boolean, 'stored result: ' || j2::text;
  assert not (j2 ->> 'changed')::boolean and j2 ->> 'refund_id' = j ->> 'refund_id', 'same refund, unchanged: ' || j2::text;
  assert j2 ->> 'sr_order_id' = '931', 'edge can retry the Shiprocket cancel: ' || j2::text;
  assert (select count(*) from public.order_refunds where order_id = p) = 1, 'one refund';
  assert pg_temp.events(p, 'cancelled') = 1, 'one cancel event';

  -- a plain cancel after Confirm stock is not a repeat
  q := pg_temp.paid_ship(v, 1, 1);
  perform public.online_order_confirm_stock(q, null);
  perform public.online_order_claim(q, 'cancel', null, 'k-cancel');
  perform public.online_order_cancel(q, null, 'customer asked');
  begin
    perform public.online_order_confirm_stock(q, null);
    assert false, 'cancelled by staff refused';
  exception when raise_exception then
    assert sqlerrm like 'confirm_stock: order must be paid%', sqlerrm;
  end;

  -- nor is prepare_process's all-unavailable cancel (from processing)
  q := pg_temp.paid_ship(v, 1, 0);
  update public.orders set status = 'processed' where id = q;
  perform public.online_order_claim(q, 'process', null, 'k-process');
  perform public.online_order_prepare_process(q, null);
  assert pg_temp.status(q) = 'cancelled', 'fixture: prepare cancelled it';
  begin
    perform public.online_order_confirm_stock(q, null);
    assert false, 'prepare cancel refused';
  exception when raise_exception then
    assert sqlerrm like 'confirm_stock: order must be paid%', sqlerrm;
  end;
end $$;
rollback;

-- confirm_stock_after_rebook_offsets_bill
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.rebooked(v, 2);
  j jsonb;
begin
  assert (select bill_id from public.orders where id = p) is not null and pg_temp.status(p) = 'paid', 'fixture: paid, bill kept';
  perform public.online_order_set_availability(p, (select id from public.order_items where order_id = p), 1, null);
  j := public.online_order_confirm_stock(p, null);
  assert j ->> 'status' = 'processed', j::text;
  assert (select count(*) from public.exchanges where order_refund_id = (j ->> 'refund_id')::uuid
            and reason = 'Rebook: unavailable') = 1, 'unavailable unit offset on the bill';
end $$;
rollback;

-- confirm_stock_refuses_pickup_and_manual
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid;
  r record;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)), '{"fulfilment":"pickup"}');
  perform pg_temp.pay(r.order_ref);
  perform public.online_order_set_availability(r.order_id, (select id from public.order_items where order_id = r.order_id), 1, null);
  begin
    perform public.online_order_confirm_stock(r.order_id, null);
    assert false, 'pickup refused';
  exception when raise_exception then
    assert sqlerrm like 'confirm_stock: order % is not a ship order', sqlerrm;
  end;
  p := pg_temp.paid_ship(v, 1, 1);
  update public.orders set courier = 'porter' where id = p;
  begin
    perform public.online_order_confirm_stock(p, null);
    assert false, 'porter refused';
  exception when raise_exception then
    assert sqlerrm like 'confirm_stock: %', sqlerrm;
  end;
  -- already processed by hand: not a repeat of Confirm stock
  p := pg_temp.processed(v, 1, 1, 'self');
  begin
    perform public.online_order_confirm_stock(p, null);
    assert false, 'manual processed refused';
  exception when raise_exception then
    assert sqlerrm like 'confirm_stock: %', sqlerrm;
  end;
  -- an op in flight
  p := pg_temp.paid_ship(v, 1, 1);
  perform public.online_order_claim(p, 'cancel', null, 'k-cancel');
  begin
    perform public.online_order_confirm_stock(p, null);
    assert false, 'cancelling refused';
  exception when raise_exception then
    assert sqlerrm like 'confirm_stock: %', sqlerrm;
  end;
end $$;
rollback;

-- ===================================================================
-- claim guard
-- ===================================================================

-- process now claims from processed (Shiprocket), never from paid
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.paid_ship(v, 1, 1);
  c jsonb;
begin
  c := public.online_order_claim(p, 'process', null, 'k-process');
  assert not (c ->> 'claimed')::boolean and c ->> 'reason' = 'status', 'paid: no process: ' || c::text;
  assert pg_temp.status(p) = 'paid', 'refusal leaves it';
  perform public.online_order_confirm_stock(p, null);
  c := public.online_order_claim(p, 'process', null, 'k-process');
  assert (c ->> 'claimed')::boolean and c ->> 'status' = 'processing', 'processed: process: ' || c::text;
  -- a manual order at processed still cannot
  p := pg_temp.processed(v, 1, 1, 'porter');
  c := public.online_order_claim(p, 'process', null, 'k-process');
  assert not (c ->> 'claimed')::boolean, 'manual processed: no process';
end $$;
rollback;

-- cancel_claim_from_processed_shiprocket
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 2, 1);
  c jsonb;
  rf uuid;
begin
  perform public.online_order_confirm_stock(p, null);
  assert pg_temp.stock(v) = 3, 'payment took 2';
  c := public.online_order_claim(p, 'cancel', null, 'k-cancel');
  assert (c ->> 'claimed')::boolean and c ->> 'status' = 'cancelling', c::text;
  rf := public.online_order_cancel(p, null, 'customer asked');
  assert rf is not null and pg_temp.status(p) = 'cancelled', 'cancelled';
  assert (select reason = 'cancel' and units = 1 from public.order_refunds where id = rf), 'cancel refunds the shipped unit';
  assert (select shipping_amount > 0 from public.order_refunds where id = rf), 'cancel refunds shipping too';
  assert pg_temp.stock(v) = 4, 'the available unit goes back on the shelf';
end $$;
rollback;

-- cancel_claim_refused_packed_shiprocket
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.packed(v, 1);
  c jsonb;
begin
  assert pg_temp.status(p) = 'packed' and (select courier from public.orders where id = p) is null, 'fixture: Shiprocket packed';
  c := public.online_order_claim(p, 'cancel', null, 'k-cancel');
  assert not (c ->> 'claimed')::boolean and c ->> 'reason' = 'status', c::text;
  assert pg_temp.status(p) = 'packed', 'stays packed';
end $$;
rollback;

-- ===================================================================
-- customer step time: Processed
-- ===================================================================

-- processed_time_stable
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 1, 1);
  t jsonb;
begin
  perform public.online_order_confirm_stock(p, null);
  perform pg_temp.at_id(pg_temp.last_event(p), '2026-11-01 01:00+00');           -- t1 confirm
  perform public._online_event(p, 'claimed', 'processed', 'processing', null, '{}');
  perform pg_temp.at_id(pg_temp.last_event(p), '2026-11-01 02:00+00');           -- t2 Choose claim
  perform public._online_event(p, 'test_back', 'processing', 'processed', null, '{}');
  perform pg_temp.at_id(pg_temp.last_event(p), '2026-11-01 03:00+00');           -- t3 failed booking returns
  perform public._online_event(p, 'sent_back', 'processing', 'processed', null, '{}');
  perform pg_temp.at_id(pg_temp.last_event(p), '2026-11-01 04:00+00');           -- t4 send back
  t := pg_temp.times(p);
  assert (t ->> 'processed')::timestamptz = '2026-11-01 01:00+00', 'Processed stays at Confirm stock: ' || t::text;

  -- a rebook starts a new attempt: the next Confirm stock is the new Processed time
  perform public._online_event(p, 'rebooked', 'shipped', 'paid', null, '{}');
  perform pg_temp.at_id(pg_temp.last_event(p), '2026-11-02 01:00+00');
  update public.orders set status = 'paid', process_plan = null where id = p;
  perform public.online_order_confirm_stock(p, null);
  perform pg_temp.at_id(pg_temp.last_event(p), '2026-11-03 01:00+00');           -- t5 confirm again
  t := pg_temp.times(p);
  assert (t ->> 'processed')::timestamptz = '2026-11-03 01:00+00', 'after rebook: new confirm: ' || t::text;
end $$;
rollback;

-- ===================================================================
-- grants
-- ===================================================================
begin;
do $$
declare
  f text;
begin
  foreach f in array array['public.online_order_confirm_stock(uuid, uuid)',
                           'public.online_order_prepare_process(uuid, uuid)',
                           'public._online_build_plan(public.orders, uuid)',
                           'public.online_order_claim(uuid, text, uuid, text)',
                           'public._order_tracking_json(uuid)'] loop
    assert has_function_privilege('service_role', f, 'execute'), f || ': service_role';
    assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'),
      f || ': anon/authenticated must not execute';
  end loop;
end $$;
rollback;

select 'test_online_orders_ship_decision: all passed' as result;
