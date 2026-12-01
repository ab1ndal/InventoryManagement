-- Tests for schema/migration_online_orders_ship_decision.sql (Confirm stock, cancel from
-- processed, stable Processed step time, saved shipper choice, fail back and send back to
-- processed, Porter/own choose). Each test is `begin; do $$ ... $$; rollback;`.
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

-- A valid package, as the edge's PackageInput.
create function pg_temp.pkg() returns jsonb language sql as $$
  select '{"weightKg": 0.8, "lengthCm": 30, "breadthCm": 25, "heightCm": 5}'::jsonb
$$;

-- A Shiprocket order through Confirm stock with a shipper chosen (courier 7, ₹120): ready to claim.
create function pg_temp.chosen(p_v uuid, p_qty int, p_avail int) returns uuid language plpgsql as $$
declare
  p uuid := pg_temp.paid_ship(p_v, p_qty, p_avail);
begin
  perform public.online_order_confirm_stock(p, null);
  perform public.online_order_set_choice(p, null, pg_temp.pkg(), 7, 120);
  return p;
end $$;

-- A Shiprocket order through Confirm stock and the courier booking: packed and billed.
create function pg_temp.packed(p_v uuid, p_qty int) returns uuid language plpgsql as $$
declare
  p uuid := pg_temp.paid_ship(p_v, p_qty, p_qty);
begin
  perform public.online_order_confirm_stock(p, null);
  perform public.online_order_set_choice(p, null, pg_temp.pkg(), 7, 120);
  perform public.online_order_claim(p, 'process', null, 'op-pack');
  perform public.online_order_prepare_process(p, null);
  perform public.online_order_checkpoint(p, 'awb_attempt', '{}', 'op-pack');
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

-- sr_create_records_at_processed (a payment-time create in flight when Confirm stock commits)
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 1, 1);
  r jsonb;
  o public.orders;
begin
  perform public.online_order_confirm_stock(p, null);
  assert pg_temp.status(p) = 'processed' and (select sr_order_id is null from public.orders where id = p), 'processed, no sr order';
  r := public.online_order_checkpoint(p, 'sr_create_failed', '{"error":"timeout"}');
  assert r = '{"step":"sr_create_failed","skipped":false}'::jsonb, r::text;
  r := public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"951","sr_shipment_id":"952"}');
  assert r = '{"step":"sr_create","skipped":false}'::jsonb, r::text;
  select * into o from public.orders where id = p;
  assert o.status = 'processed' and o.sr_order_id = '951' and o.sr_shipment_id = '952' and o.sr_sync_status = 'ok',
    'ids recorded at processed: ' || row_to_json(o)::text;
  r := public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"961","sr_shipment_id":"962"}');
  assert r = '{"step":"sr_create","skipped":true}'::jsonb and (select sr_order_id = '951' from public.orders where id = p),
    'second create does not overwrite: ' || r::text;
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
  update public.orders set status = 'processed', chosen_courier_id = 7 where id = q;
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
  perform public.online_order_set_choice(p, null, pg_temp.pkg(), 7, 120);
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
-- saved shipper choice
-- ===================================================================

-- set_choice_saves_columns
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  p uuid := pg_temp.paid_ship(v, 1, 1);
  o public.orders;
  ev public.order_events;
begin
  perform public.online_order_confirm_stock(p, null);
  update public.orders set process_error = 'earlier failure', porter_fare = 150 where id = p;
  perform public.online_order_set_choice(p, null, '{"weightKg": 1.2, "lengthCm": 40, "breadthCm": 30, "heightCm": 8}', 51, 135.50);
  select * into o from public.orders where id = p;
  assert o.package_weight_kg = 1.2 and o.package_length_cm = 40 and o.package_breadth_cm = 30 and o.package_height_cm = 8,
    'package saved: ' || row_to_json(o)::text;
  assert o.chosen_courier_id = 51 and o.chosen_rate = 135.50, 'courier and rate saved';
  assert o.porter_fare = 150, 'porter_fare untouched';
  assert o.process_error is null, 'error cleared';
  assert o.status = 'processed' and o.op_action is null and o.courier is null, 'status unchanged, no op';
  select * into ev from public.order_events where order_id = p and kind = 'choice';
  assert ev.from_status = 'processed' and ev.to_status = 'processed', 'event status unchanged';
  assert ev.data -> 'package' = '{"weightKg": 1.2, "lengthCm": 40, "breadthCm": 30, "heightCm": 8}'::jsonb
     and (ev.data ->> 'courier_id')::int = 51 and (ev.data ->> 'rate')::numeric = 135.50, 'event data: ' || ev.data::text;
  -- a second choice overwrites the first
  perform public.online_order_set_choice(p, null, pg_temp.pkg(), 7, 120);
  select * into o from public.orders where id = p;
  assert o.chosen_courier_id = 7 and o.chosen_rate = 120 and o.package_weight_kg = 0.8 and o.package_height_cm = 5, 'overwritten';
  assert pg_temp.events(p, 'choice') = 2, 'one event per choice';
end $$;
rollback;

-- set_choice_refused_when_not_processed
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid;
begin
  -- paid
  p := pg_temp.paid_ship(v, 1, 1);
  begin
    perform public.online_order_set_choice(p, null, pg_temp.pkg(), 7, 120);
    assert false, 'paid refused';
  exception when raise_exception then
    assert sqlerrm like 'set_choice: %', sqlerrm;
  end;
  -- processing (Choose in flight)
  p := pg_temp.chosen(v, 1, 1);
  perform public.online_order_claim(p, 'process', null, 'k-process');
  begin
    perform public.online_order_set_choice(p, null, pg_temp.pkg(), 9, 99);
    assert false, 'processing refused';
  exception when raise_exception then
    assert sqlerrm like 'set_choice: %', sqlerrm;
  end;
  assert (select chosen_courier_id from public.orders where id = p) = 7, 'choice kept while booking';
  -- porter order at processed
  p := pg_temp.processed(v, 1, 1, 'porter');
  begin
    perform public.online_order_set_choice(p, null, pg_temp.pkg(), 7, 120);
    assert false, 'porter refused';
  exception when raise_exception then
    assert sqlerrm like 'set_choice: %', sqlerrm;
  end;
  assert (select chosen_courier_id is null from public.orders where id = p), 'porter: nothing written';
end $$;
rollback;

-- set_choice_rejects_bad_package
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.paid_ship(v, 1, 1);
begin
  perform public.online_order_confirm_stock(p, null);
  begin
    perform public.online_order_set_choice(p, null, '{"weightKg": 0, "lengthCm": 30, "breadthCm": 25, "heightCm": 5}', 7, 120);
    assert false, 'weight 0 refused';
  exception when check_violation then null;
  end;
  begin
    perform public.online_order_set_choice(p, null, '{"weightKg": 30.1, "lengthCm": 30, "breadthCm": 25, "heightCm": 5}', 7, 120);
    assert false, 'weight 30.1 refused';
  exception when check_violation then null;
  end;
  begin
    perform public.online_order_set_choice(p, null, '{"weightKg": 1, "lengthCm": 30, "breadthCm": 25, "heightCm": 151}', 7, 120);
    assert false, 'height 151 refused';
  exception when check_violation then null;
  end;
  begin
    perform public.online_order_set_choice(p, null, '{"weightKg": 1, "lengthCm": 0, "breadthCm": 25, "heightCm": 5}', 7, 120);
    assert false, 'length 0 refused';
  exception when check_violation then null;
  end;
  begin
    perform public.online_order_set_choice(p, null, '{"weightKg": 1, "lengthCm": 30, "heightCm": 5}', 7, 120);
    assert false, 'missing breadth refused';
  exception when raise_exception then
    assert sqlerrm like 'set_choice: package needs%', sqlerrm;
  end;
  begin
    perform public.online_order_set_choice(p, null, pg_temp.pkg(), null, 120);
    assert false, 'missing courier refused';
  exception when raise_exception then
    assert sqlerrm like 'set_choice: courier%', sqlerrm;
  end;
  assert (select package_weight_kg is null and chosen_courier_id is null from public.orders where id = p), 'nothing written';
end $$;
rollback;

-- claim_process_refused_without_choice
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.paid_ship(v, 1, 1);
  c jsonb;
begin
  perform public.online_order_confirm_stock(p, null);
  c := public.online_order_claim(p, 'process', null, 'k-process');
  assert not (c ->> 'claimed')::boolean and c ->> 'reason' = 'status', 'no choice: refused: ' || c::text;
  assert pg_temp.status(p) = 'processed', 'refusal leaves it';
end $$;
rollback;

-- claim_process_from_processed_after_set_choice
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 1, 1);
  c jsonb;
begin
  c := public.online_order_claim(p, 'process', null, 'k-process');
  assert (c ->> 'claimed')::boolean and not (c ->> 'resumed')::boolean and c ->> 'status' = 'processing', c::text;
  assert (select chosen_courier_id = 7 and package_length_cm = 30 from public.orders where id = p), 'choice kept for the booking';
  -- the same key resumes (Retry), unchanged
  update public.orders set op_lease_until = now() - interval '1 minute' where id = p;
  c := public.online_order_claim(p, 'process', null, 'k-process');
  assert (c ->> 'claimed')::boolean and (c ->> 'resumed')::boolean, 'resume: ' || c::text;
end $$;
rollback;

-- ===================================================================
-- failure before an AWB: back to processed
-- ===================================================================

-- return_to_processed_before_awb
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 2, 1);
  plan jsonb;
  o public.orders;
  ev public.order_events;
begin
  perform public.online_order_claim(p, 'process', null, 'k-process');
  plan := public.online_order_prepare_process(p, null);
  perform public.online_order_checkpoint(p, 'sr_create', '{"sr_order_id":"941","sr_shipment_id":"942"}', 'k-process');
  perform public.online_order_checkpoint(p, 'sr_update', '{}', 'k-process');
  assert (select sr_updated_at is not null from public.orders where id = p), 'fixture: package sent';
  perform public.online_order_return_to_processed(p, null, 'k-process', 'Courier 7 refused the pickup pincode');
  select * into o from public.orders where id = p;
  assert o.status = 'processed', 'back to processed: ' || o.status;
  assert o.process_error = 'Courier 7 refused the pickup pincode', 'error shown';
  assert o.sr_updated_at is null, 'next Choose sends the package again (RF1)';
  assert o.op_key is null and o.op_action is null and o.op_actor is null and o.op_lease_until is null, 'op cleared';
  assert o.process_plan = plan, 'plan kept';
  assert o.sr_order_id = '941' and o.chosen_courier_id = 7 and o.package_weight_kg = 0.8, 'Shiprocket order, choice and package kept';
  assert (select available_qty = 1 and refunded_qty = 1 from public.order_items where order_id = p), 'shelf check and refund kept';
  assert (select count(*) from public.order_refunds where order_id = p) = 1, 'no new refund';
  select * into ev from public.order_events where order_id = p and kind = 'choose_failed';
  assert ev.from_status = 'processing' and ev.to_status = 'processed'
     and ev.data ->> 'error' = 'Courier 7 refused the pickup pincode' and ev.data ->> 'op_key' = 'k-process',
    'event: ' || coalesce(row_to_json(ev)::text, 'none');
  -- choose again: a fresh claim works and prepare returns the stored plan
  perform public.online_order_set_choice(p, null, '{"weightKg": 1.0, "lengthCm": 30, "breadthCm": 20, "heightCm": 5}', 9, 140);
  perform public.online_order_claim(p, 'process', null, 'k-process-2');
  assert public.online_order_prepare_process(p, null) = plan, 'same plan';
  assert (select process_error is null from public.orders where id = p), 'claim clears the error';
end $$;
rollback;

-- return_to_processed_refused_after_awb
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 1, 1);
begin
  perform public.online_order_claim(p, 'process', null, 'k-process');
  perform public.online_order_prepare_process(p, null);
  perform public.online_order_checkpoint(p, 'awb', '{"awb":"AWB-RTP","courier_id":7,"courier_name":"Test Courier"}', 'k-process');
  begin
    perform public.online_order_return_to_processed(p, null, 'k-process', 'pickup failed');
    assert false, 'after AWB refused';
  exception when raise_exception then
    assert sqlerrm like 'return_to_processed: %AWB%', sqlerrm;
  end;
  assert (select status = 'processing' and op_key = 'k-process' and awb = 'AWB-RTP' from public.orders where id = p),
    'stays processing for Retry';
end $$;
rollback;

-- return_to_processed_stale_key
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 1, 1);
begin
  perform public.online_order_claim(p, 'process', null, 'k-process');
  begin
    perform public.online_order_return_to_processed(p, null, 'k-other', 'x');
    assert false, 'other key refused';
  exception when raise_exception then
    assert sqlerrm like 'return_to_processed: stale operation%', sqlerrm;
  end;
  begin
    perform public.online_order_return_to_processed(p, null, null, 'x');
    assert false, 'null key refused';
  exception when raise_exception then
    assert sqlerrm like 'return_to_processed: stale operation%', sqlerrm;
  end;
  -- a send back holds the order now: the old Process key is stale, and a send back key is not a process op
  update public.orders set op_lease_until = now() - interval '1 minute' where id = p;
  perform public.online_order_claim(p, 'send_back', null, 'k-sb');
  begin
    perform public.online_order_return_to_processed(p, null, 'k-process', 'x');
    assert false, 'superseded key refused';
  exception when raise_exception then
    assert sqlerrm like 'return_to_processed: stale operation%', sqlerrm;
  end;
  begin
    perform public.online_order_return_to_processed(p, null, 'k-sb', 'x');
    assert false, 'send back op refused';
  exception when raise_exception then
    assert sqlerrm like 'return_to_processed: %', sqlerrm;
  end;
  assert pg_temp.status(p) = 'processing', 'unchanged';
end $$;
rollback;

-- awb_attempt_checkpoint_sets_once_and_is_fenced
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 1, 1);
  t timestamptz;
  r jsonb;
begin
  begin
    perform public.online_order_checkpoint(p, 'awb_attempt', '{}', 'k-process');
    assert false, 'not processing: refused';
  exception when raise_exception then
    assert sqlerrm like 'checkpoint awb_attempt: %', sqlerrm;
  end;
  perform public.online_order_claim(p, 'process', null, 'k-process');
  begin
    perform public.online_order_checkpoint(p, 'awb_attempt', '{}', null);
    assert false, 'no key refused';
  exception when raise_exception then
    assert sqlerrm like 'checkpoint awb_attempt: stale operation%', sqlerrm;
  end;
  begin
    perform public.online_order_checkpoint(p, 'awb_attempt', '{}', 'k-other');
    assert false, 'other key refused';
  exception when raise_exception then
    assert sqlerrm like 'checkpoint awb_attempt: stale operation%', sqlerrm;
  end;
  assert (select awb_attempted_at is null from public.orders where id = p), 'refusals wrote nothing';
  r := public.online_order_checkpoint(p, 'awb_attempt', '{}', 'k-process');
  assert r = '{"step":"awb_attempt","skipped":false}'::jsonb, r::text;
  select awb_attempted_at into t from public.orders where id = p;
  assert t is not null, 'set';
  update public.orders set awb_attempted_at = t - interval '1 hour' where id = p;
  r := public.online_order_checkpoint(p, 'awb_attempt', '{}', 'k-process');
  assert r = '{"step":"awb_attempt","skipped":true}'::jsonb, 'write-once: ' || r::text;
  assert (select awb_attempted_at = t - interval '1 hour' from public.orders where id = p), 'first attempt time kept';
  assert (select count(*) from public.order_events
           where order_id = p and kind = 'checkpoint' and data ->> 'step' = 'awb_attempt') = 1, 'one event';
end $$;
rollback;

-- return_to_processed_refused_after_awb_attempt (the AWB call got no answer: an AWB may exist)
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 1, 1);
begin
  perform public.online_order_claim(p, 'process', null, 'k-process');
  perform public.online_order_prepare_process(p, null);
  perform public.online_order_checkpoint(p, 'awb_attempt', '{}', 'k-process');
  begin
    perform public.online_order_return_to_processed(p, null, 'k-process', 'courier refused');
    assert false, 'after an AWB request refused';
  exception when raise_exception then
    assert sqlerrm like 'return_to_processed: AWB already requested%', sqlerrm;
  end;
  assert (select status = 'processing' and op_key = 'k-process' and awb is null and awb_attempted_at is not null
            from public.orders where id = p), 'stays processing for Retry / Send back';
end $$;
rollback;

-- ===================================================================
-- send back and rebook
-- ===================================================================

-- send_back_returns_to_processed_keeping_plan
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 2, 1);
  plan jsonb;
  o public.orders;
  r jsonb;
  ev public.order_events;
begin
  perform public.online_order_claim(p, 'process', null, 'op-old');
  plan := public.online_order_prepare_process(p, null);
  update public.orders set sr_order_id = '111', sr_shipment_id = '222' where id = p;
  perform public.online_order_checkpoint(p, 'awb_attempt', '{}', 'op-old');
  perform public.online_order_checkpoint(p, 'awb', '{"awb":"AWBOLD","courier_id":7,"courier_name":"T"}', 'op-old');
  update public.orders set op_lease_until = now() - interval '1 minute' where id = p;
  perform public.online_order_claim(p, 'send_back', null, 'op-sb');
  perform public.online_order_checkpoint(p, 'sr_cancelled', '{}', 'op-sb');
  r := public.online_order_send_back(p, null, 'op-sb');
  assert r ->> 'status' = 'processed' and r ->> 'old_awb' = 'AWBOLD' and r ->> 'old_sr_order_id' = '111', r::text;
  select * into o from public.orders where id = p;
  assert o.status = 'processed' and o.sr_attempt = 2, 'processed, attempt 2';
  assert o.process_plan = plan, 'plan kept';
  assert o.awb is null and o.sr_order_id is null and o.sr_shipment_id is null and o.sr_updated_at is null
     and o.courier_id is null and o.courier_name is null and o.courier is null, 'booking cleared';
  assert o.chosen_courier_id is null and o.chosen_rate is null, 'choice cleared: Choose again';
  assert o.package_weight_kg = 0.8 and o.package_length_cm = 30, 'package kept as the prefill';
  assert o.awb_attempted_at is null, 'AWB request cleared with the booking';
  assert o.op_key is null and o.op_action is null and o.sr_cancelled_op_key is null, 'op cleared';
  assert (select available_qty = 1 and stock_taken = 1 and refunded_qty = 1 and shipped_qty = 0
            from public.order_items where order_id = p), 'shelf check kept';
  select * into ev from public.order_events where order_id = p and kind = 'sent_back';
  assert ev.from_status = 'processing' and ev.to_status = 'processed', 'event processing -> processed';
  -- lost response: same key returns the stored result
  r := public.online_order_send_back(p, null, 'op-sb');
  assert r ->> 'status' = 'processed' and r ->> 'old_awb' = 'AWBOLD', 'repeat: ' || r::text;
  assert (select sr_attempt from public.orders where id = p) = 2, 'repeat writes nothing';
  -- no new choice yet: process refused; after one, claimed
  assert not (public.online_order_claim(p, 'process', null, 'op-new') ->> 'claimed')::boolean, 'needs a new choice';
  perform public.online_order_set_choice(p, null, pg_temp.pkg(), 9, 140);
  assert (public.online_order_claim(p, 'process', null, 'op-new') ->> 'claimed')::boolean, 'Choose again';
  assert public.online_order_prepare_process(p, null) = plan, 'no second refund';
end $$;
rollback;

-- send_back_without_plan_returns_to_paid (an order claimed before this migration)
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.paid_ship(v, 2, 1);
  r jsonb;
begin
  update public.orders set status = 'processed', chosen_courier_id = 7 where id = p;
  perform public.online_order_claim(p, 'process', null, 'op-old');
  update public.orders set op_lease_until = now() - interval '1 minute' where id = p;
  perform public.online_order_claim(p, 'send_back', null, 'op-sb');
  r := public.online_order_send_back(p, null, 'op-sb');
  assert r ->> 'status' = 'paid' and pg_temp.status(p) = 'paid', 'no Confirm stock yet: back to paid: ' || r::text;
  assert (select available_qty is null and stock_taken = 2 from public.order_items where order_id = p), 'shelf check again';
  assert (select to_status from public.order_events where order_id = p and kind = 'sent_back') = 'paid', 'event to paid';
  assert (select chosen_courier_id is null from public.orders where id = p), 'choice cleared';
  r := public.online_order_send_back(p, null, 'op-sb');
  assert r ->> 'status' = 'paid', 'repeat: ' || r::text;
end $$;
rollback;

-- rebook_still_resets_to_paid
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.rebooked(v, 1);
  o public.orders;
begin
  select * into o from public.orders where id = p;
  assert o.status = 'paid' and o.process_plan is null and o.sr_attempt = 2 and o.bill_id is not null, 'rebook: paid, plan cleared';
  assert (select available_qty is null from public.order_items where order_id = p), 'shelf check again';
  assert o.chosen_courier_id is null and o.chosen_rate is null, 'choice cleared';
  assert o.awb_attempted_at is null, 'AWB request cleared';
  assert (select to_status from public.order_events where order_id = p and kind = 'rebooked') = 'paid', 'event to paid';
end $$;
rollback;

-- ===================================================================
-- Porter / own delivery choose
-- ===================================================================

-- choose_manual_porter_to_packed
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 2, 1);
  plan jsonb;
  j jsonb;
  o public.orders;
  ev public.order_events;
begin
  update public.orders set sr_order_id = '951', sr_shipment_id = '952' where id = p;  -- made at payment
  update public.orders set process_error = 'courier refused' where id = p;
  select process_plan into plan from public.orders where id = p;
  j := public.online_order_choose_manual(p, null, 'porter', 180);
  assert j ->> 'status' = 'packed' and (j ->> 'changed')::boolean and j ->> 'sr_order_id' = '951', j::text;
  select * into o from public.orders where id = p;
  assert o.status = 'packed' and o.courier = 'porter' and o.courier_name = 'Porter' and o.porter_fare = 180, row_to_json(o)::text;
  assert o.process_plan = plan, 'plan kept';
  assert o.chosen_courier_id is null and o.chosen_rate is null and o.process_error is null, 'Shiprocket choice and error cleared';
  assert o.bill_id is null and pg_temp.bills(p) = 0, 'no bill at packed';
  assert (select shipped_qty from public.order_items where order_id = p) = 0, 'nothing shipped yet';
  select * into ev from public.order_events where order_id = p and kind = 'packed';
  assert ev.from_status = 'processed' and ev.to_status = 'packed' and ev.data ->> 'courier' = 'porter'
     and (ev.data ->> 'porter_fare')::numeric = 180, 'event: ' || coalesce(ev.data::text, 'none');
  -- fare optional
  p := pg_temp.chosen(v, 1, 1);
  j := public.online_order_choose_manual(p, null, 'porter', null);
  assert j ->> 'status' = 'packed' and (select porter_fare is null and courier = 'porter' from public.orders where id = p), j::text;
end $$;
rollback;

-- choose_manual_self
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.paid_ship(v, 1, 1);
  j jsonb;
  o public.orders;
begin
  perform public.online_order_confirm_stock(p, null);
  j := public.online_order_choose_manual(p, null, 'self', 180);
  select * into o from public.orders where id = p;
  assert j ->> 'status' = 'packed' and o.status = 'packed' and o.courier = 'self'
     and o.courier_name = 'Bindal''s Creation', row_to_json(o)::text;
  assert o.porter_fare is null, 'no fare for own delivery';
  begin
    perform public.online_order_choose_manual(pg_temp.paid_ship(v, 1, 1), null, 'dhl', null);
    assert false, 'bad courier refused';
  exception when raise_exception then
    assert sqlerrm like 'choose_manual: courier must be porter or self%', sqlerrm;
  end;
end $$;
rollback;

-- choose_manual_repeat_noop
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 1, 1);
  j jsonb;
begin
  update public.orders set sr_order_id = '961', sr_shipment_id = '962' where id = p;  -- made at payment
  perform public.online_order_choose_manual(p, null, 'porter', 180);
  j := public.online_order_choose_manual(p, null, 'porter', 999);
  assert j ->> 'status' = 'packed' and not (j ->> 'changed')::boolean and j -> 'sr_order_id' = 'null'::jsonb, j::text;
  assert (select porter_fare from public.orders where id = p) = 180, 'repeat writes nothing';
  assert pg_temp.events(p, 'packed') = 1, 'one event';
  begin
    perform public.online_order_choose_manual(p, null, 'self', null);
    assert false, 'a different courier is not a repeat';
  exception when raise_exception then
    assert sqlerrm like 'choose_manual: %', sqlerrm;
  end;
end $$;
rollback;

-- choose_manual_refused_from_paid (and other wrong states)
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid;
begin
  p := pg_temp.paid_ship(v, 1, 1);
  begin
    perform public.online_order_choose_manual(p, null, 'porter', null);
    assert false, 'paid refused';
  exception when raise_exception then
    assert sqlerrm like 'choose_manual: %', sqlerrm;
  end;
  assert pg_temp.status(p) = 'paid' and (select courier is null from public.orders where id = p), 'nothing written';
  -- Shiprocket booking in flight
  p := pg_temp.chosen(v, 1, 1);
  perform public.online_order_claim(p, 'process', null, 'k-process');
  begin
    perform public.online_order_choose_manual(p, null, 'porter', null);
    assert false, 'processing refused';
  exception when raise_exception then
    assert sqlerrm like 'choose_manual: %', sqlerrm;
  end;
  -- Shiprocket packed
  p := pg_temp.packed(v, 1);
  begin
    perform public.online_order_choose_manual(p, null, 'porter', null);
    assert false, 'Shiprocket packed refused';
  exception when raise_exception then
    assert sqlerrm like 'choose_manual: %', sqlerrm;
  end;
end $$;
rollback;

-- manual_advance_after_choose_manual
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 9);
  p uuid := pg_temp.chosen(v, 2, 1);
  j jsonb;
begin
  perform public.online_order_choose_manual(p, null, 'porter', 200);
  assert pg_temp.bills(p) = 0, 'no bill at packed';
  j := public.online_order_manual_advance(p, null, 'shipped');
  assert j ->> 'status' = 'shipped' and (j ->> 'changed')::boolean and j ->> 'bill_id' is not null, j::text;
  assert pg_temp.bills(p) = 1 and (select bill_id is not null from public.orders where id = p), 'bill at picked up';
  assert (select shipped_qty = 1 from public.order_items where order_id = p), 'shipped the available unit';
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
                           'public._order_tracking_json(uuid)',
                           'public.online_order_set_choice(uuid, uuid, jsonb, integer, numeric)',
                           'public.online_order_return_to_processed(uuid, uuid, text, text)',
                           'public.online_order_checkpoint(uuid, text, jsonb, text)',
                           'public._online_resend_reset(uuid, text)',
                           'public._online_resend_reset_processed(uuid)',
                           'public.online_order_send_back(uuid, uuid, text)',
                           'public.online_order_choose_manual(uuid, uuid, text, numeric)'] loop
    assert has_function_privilege('service_role', f, 'execute'), f || ': service_role';
    assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'),
      f || ': anon/authenticated must not execute';
  end loop;
  -- New order columns: admins read orders through the table-level select grant (RLS admin-only).
  foreach f in array array['package_weight_kg', 'package_length_cm', 'package_breadth_cm', 'package_height_cm',
                           'chosen_courier_id', 'chosen_rate', 'porter_fare', 'awb_attempted_at'] loop
    assert has_column_privilege('authenticated', 'public.orders', f, 'select'), f || ': admin screen reads it';
    assert not has_column_privilege('anon', 'public.orders', f, 'select'), f || ': anon must not read';
    assert not has_column_privilege('authenticated', 'public.orders', f, 'update'), f || ': written by functions only';
  end loop;
end $$;
rollback;

select 'test_online_orders_ship_decision: all passed' as result;
