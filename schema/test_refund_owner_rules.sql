-- Tests for schema/migration_refund_owner_rules.sql (owner refund rules 2026-12-12): shop-side
-- refunds go to the original payment at once, returns carry the customer's stored choice, RTO is
-- received then checked, "refund started" job. Each test is begin; do $$ ... $$; rollback;.
-- Run locally:
--   scripts/test-db.sh up
--   scripts/test-db.sh sql <the chain in schema/test_orders_shipping_speed.sql> \
--     schema/migration_failed_refund_terminal.sql schema/migration_exchange_record_return_date.sql \
--     schema/migration_refund_owner_rules.sql schema/test_refund_owner_rules.sql
--   scripts/test-db.sh down
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ---------- fixture helpers (copied from schema/test_online_returns.sql) ----------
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

create function pg_temp.mk_customer(p_credit numeric, p_phone text, p_auth boolean default true)
returns int language plpgsql as $$
declare
  u uuid;
  c int;
begin
  if p_auth then
    insert into auth.users (id, email) values (gen_random_uuid(), 'u' || replace(gen_random_uuid()::text, '-', '') || '@t.in')
    returning id into u;
  end if;
  insert into public.customers (first_name, phone, customer_ulid, store_credit, auth_user_id)
  values ('Reg', p_phone, left(replace(gen_random_uuid()::text, '-', ''), 26), p_credit, u)
  returning customerid into c;
  return c;
end $$;

create function pg_temp.auth_of(p_customer int) returns uuid language sql as $$
  select auth_user_id from public.customers where customerid = p_customer
$$;

-- Builds a quote the way the edge function would (greedy shares, which satisfy the
-- same invariants) and calls online_order_create.
-- p_lines: [{v: variant uuid, qty}]; p_opt: {phone, auth_user, promo_code, voucher_code,
-- credit, shipping, attempt_key, token_hash}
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
  v_ship := coalesce((p_opt ->> 'shipping')::numeric, case when v_goods >= 5000 then 0 else 99 end);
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
      'address', jsonb_build_object('line1', '1 Test Road', 'city', 'Ghaziabad', 'state', 'Uttar Pradesh', 'pincode', '201001'),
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

create function pg_temp.credit(p_c int) returns numeric language sql as $$
  select round(store_credit::numeric, 2) from public.customers where customerid = p_c
$$;

-- Moves an order through claim/prepare/checkpoints/packed. Returns bill id.
create function pg_temp.pack(p_order uuid) returns int language plpgsql as $$
begin
  update public.orders set status = 'processed', chosen_courier_id = 7 where id = p_order;  -- Confirm stock, shipper chosen
  perform public.online_order_claim(p_order, 'process', null, 'op-pack');
  perform public.online_order_prepare_process(p_order, null);
  perform public.online_order_checkpoint(p_order, 'awb', jsonb_build_object('awb', 'AWB' || left(p_order::text, 8), 'courier_id', 7, 'courier_name', 'Test Courier'), 'op-pack');
  perform public.online_order_checkpoint(p_order, 'label', '{"label_url":"https://x/label.pdf"}', 'op-pack');
  return public.online_order_mark_packed(p_order, '{}'::jsonb, null, 'op-pack');
end $$;

-- shipped order helper: returns order id and awb
create function pg_temp.delivered_order(p_qty int default 3, p_ago interval default interval '3 days',
                                        out o_id uuid, out i_id uuid) language plpgsql as $$
declare
  v uuid := pg_temp.mk_variant(1000, 10);
  r record;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', p_qty)));
  perform pg_temp.pay(r.order_ref);
  perform public.online_order_set_availability(r.order_id, i.id, i.qty, null) from public.order_items i where i.order_id = r.order_id;
  perform pg_temp.pack(r.order_id);
  o_id := r.order_id;
  update public.orders set paid_at = now() - interval '20 days' where id = o_id;
  perform public.online_order_apply_tracking((select awb from public.orders where id = o_id), 'shipped', '{"shipment_status_id":6}');
  perform public.online_order_mark_delivered(o_id, null, now() - p_ago, 'test');
  select id into i_id from public.order_items where order_id = o_id;
end $$;

create function pg_temp.item_of(p_order uuid) returns uuid language sql as $$
  select id from public.order_items where order_id = p_order order by line_no limit 1
$$;

create function pg_temp.variant_of(p_item uuid) returns uuid language sql as $$
  select variantid from public.order_items where id = p_item
$$;

create function pg_temp.recv_items(p_item uuid, p_received int, p_restock int) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('item_id', p_item, 'received_units', p_received, 'restock_units', p_restock))
$$;

create function pg_temp.recv(p_ret uuid, p_item uuid, p_received int, p_restock int, p_note text default null)
returns jsonb language sql as $$
  select public.online_return_receive(p_ret, null, pg_temp.recv_items(p_item, p_received, p_restock), p_note)
$$;

create function pg_temp.photo(p_ret uuid) returns void language sql as $$
  insert into public.order_return_photos (return_id, path)
  select p_ret, r.order_id || '/' || p_ret || '/' || gen_random_uuid() || '.jpg' from public.order_returns r where r.id = p_ret
$$;

create function pg_temp.open_ret(p_order uuid, p_item uuid, p_units int, p_choice text) returns uuid language sql as $$
  select case when p_choice is null then
    public.online_return_open(p_order, null, false, 'change_of_mind', now(),
      jsonb_build_array(jsonb_build_object('item_id', p_item, 'units', p_units)), 'customer called', null, null)
  else
    public.online_return_open(p_order, null, false, 'change_of_mind', now(),
      jsonb_build_array(jsonb_build_object('item_id', p_item, 'units', p_units)), 'customer called', null, null, p_choice)
  end
$$;

create function pg_temp.initiated_job(p_refund uuid) returns boolean language sql as $$
  select exists (select 1 from public.order_jobs where kind = 'refund_notify' and ref_id = p_refund::text || ':initiated')
$$;

-- paid order with an item: returns order id, item id, variant
create function pg_temp.paid_order(p_qty int, out o_id uuid, out i_id uuid, out v_id uuid) language plpgsql as $$
declare
  r record;
begin
  v_id := pg_temp.mk_variant(1000, 10);
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v_id, 'qty', p_qty)));
  perform pg_temp.pay(r.order_ref);
  o_id := r.order_id;
  select id into i_id from public.order_items where order_id = o_id;
end $$;

-- grants: new RPCs are service only; settle / 6-arg create are internal
begin;
do $$
begin
  assert not has_function_privilege('authenticated', 'public.online_order_rto_check(uuid,uuid,jsonb,text)', 'execute'), 'rto check service only';
  assert has_function_privilege('service_role', 'public.online_order_rto_check(uuid,uuid,jsonb,text)', 'execute'), 'service rto check';
  assert not has_function_privilege('anon', 'public._online_refund_settle(uuid,text,text)', 'execute'), 'settle internal';
  assert not has_function_privilege('authenticated',
    'public.online_return_open(uuid,uuid,boolean,text,timestamptz,jsonb,text,text,text,text)', 'execute'), 'open service only';
end $$;
rollback;

-- rule 2: staff cancel → original payment at once: no token, legs processing, initiated job
begin;
do $$
declare
  s record := pg_temp.paid_order(1);
  rid uuid;
  rf public.order_refunds;
begin
  rid := public.online_order_cancel(s.o_id, null, 'test');
  select * into rf from public.order_refunds where id = rid;
  assert rf.choice = 'original' and rf.status = 'processing' and rf.token is null and rf.token_expires_at is null,
    'cancel refund: ' || row_to_json(rf)::text;
  assert (select count(*) from public.online_refund_open_legs(rid)) >= 1, 'gateway legs ready to submit';
  assert not exists (select 1 from public.order_refund_legs where refund_id = rid and status = 'pending'), 'no pending leg';
  assert pg_temp.initiated_job(rid), 'refund started job';
  -- sweeper submits after the grace (legs_due): visible once updated_at is old
  update public.order_refund_legs set updated_at = now() - interval '11 minutes' where refund_id = rid;
  assert exists (select 1 from public.online_refund_legs_due() d where d.refund_id = rid and d.action = 'submit'), 'sweeper picks it up';
  assert not exists (select 1 from public.online_refund_default_expired()), 'nothing to default';
end $$;
rollback;

-- rule 2: credit spent comes back as credit; gateway part to original
begin;
do $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  c int := pg_temp.mk_customer(600, '+919888800001');
  r record;
  rid uuid;
begin
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    jsonb_build_object('auth_user', pg_temp.auth_of(c), 'credit', 600));
  perform pg_temp.pay(r.order_ref);
  rid := public.online_order_cancel(r.order_id, null, 'test');
  assert pg_temp.credit(c) = 600, 'credit back at once: ' || pg_temp.credit(c);
  assert (select status from public.order_refund_legs where refund_id = rid and source = 'credit') = 'completed', 'credit leg done';
  assert (select status = 'processing' and destination = 'original' from public.order_refund_legs
           where refund_id = rid and source = 'gateway'), 'gateway leg to original';
end $$;
rollback;

-- rule 2: unavailable (confirm stock, nothing left) → original at once
begin;
do $$
declare
  s record := pg_temp.paid_order(2);
  rid uuid;
begin
  perform public.online_order_set_availability(s.o_id, s.i_id, 0, null);
  perform public.online_order_confirm_stock(s.o_id, null);
  select id into rid from public.order_refunds where order_id = s.o_id and reason = 'unavailable';
  assert rid is not null, 'unavailable refund made';
  assert (select choice = 'original' and status = 'processing' and token is null from public.order_refunds where id = rid),
    'unavailable refund goes to original';
end $$;
rollback;

-- rule 4: stock_race keeps the choice link
begin;
do $$
declare
  s record := pg_temp.paid_order(1);
  rid uuid;
begin
  rid := public._online_refund_create(s.o_id, 'stock_race',
    jsonb_build_array(jsonb_build_object('item_id', s.i_id, 'units', 1)), false, null);
  assert (select status = 'awaiting_choice' and choice is null and token is not null from public.order_refunds where id = rid),
    'stock race awaits choice';
  assert not pg_temp.initiated_job(rid), 'no started job before the choice';
  perform public.online_refund_choose((select token from public.order_refunds where id = rid), 'original');
  assert pg_temp.initiated_job(rid), 'started job after shopper picks original';
end $$;
rollback;

-- 48 h default sends the started job too
begin;
do $$
declare
  s record := pg_temp.paid_order(1);
  rid uuid;
begin
  rid := public._online_refund_create(s.o_id, 'stock_race',
    jsonb_build_array(jsonb_build_object('item_id', s.i_id, 'units', 1)), false, null);
  update public.order_refunds set token_expires_at = now() - interval '1 minute' where id = rid;
  assert (select array_agg(x) from public.online_refund_default_expired() x) = array[rid], 'defaulted';
  assert (select choice = 'original' and status = 'processing' from public.order_refunds where id = rid), 'original';
  assert pg_temp.initiated_job(rid), 'started job';
end $$;
rollback;

-- rule 1: return opened with store credit → refund completes on receive, no token (guest → voucher)
begin;
do $$
declare
  s record := pg_temp.delivered_order(2);
  ret uuid;
  res jsonb;
  rid uuid;
begin
  ret := pg_temp.open_ret(s.o_id, s.i_id, 1, 'store_credit');
  assert (select refund_choice from public.order_returns where id = ret) = 'store_credit', 'choice stored';
  res := pg_temp.recv(ret, s.i_id, 1, 1);
  rid := (res ->> 'refund_id')::uuid;
  assert (select choice = 'store_credit' and status = 'completed' and token is null from public.order_refunds where id = rid),
    'credit at once: ' || (select row_to_json(x)::text from public.order_refunds x where x.id = rid);
  assert exists (select 1 from public.order_refund_legs where refund_id = rid and destination = 'voucher' and status = 'completed'),
    'guest gets a voucher';
  assert exists (select 1 from public.order_jobs where ref_id = rid::text || ':completed'), 'completed email job';
  assert not pg_temp.initiated_job(rid), 'no started job for credit';
end $$;
rollback;

-- rule 1: return opened with original → legs processing on receive
begin;
do $$
declare
  s record := pg_temp.delivered_order(2);
  ret uuid;
  rid uuid;
begin
  ret := pg_temp.open_ret(s.o_id, s.i_id, 1, 'original');
  rid := (pg_temp.recv(ret, s.i_id, 1, 1) ->> 'refund_id')::uuid;
  assert (select choice = 'original' and status = 'processing' and token is null from public.order_refunds where id = rid),
    'original at once';
  assert pg_temp.initiated_job(rid), 'started job';
end $$;
rollback;

-- rule 1: a return opened without a choice (old request) keeps the choice email; bad choice rejected
begin;
do $$
declare
  s record := pg_temp.delivered_order(2);
  ret uuid;
  rid uuid;
begin
  begin
    perform pg_temp.open_ret(s.o_id, s.i_id, 1, 'cash');
    assert false, 'bad choice accepted';
  exception when raise_exception then null;
  end;
  ret := pg_temp.open_ret(s.o_id, s.i_id, 1, null);
  rid := (pg_temp.recv(ret, s.i_id, 1, 1) ->> 'refund_id')::uuid;
  assert (select status = 'awaiting_choice' and token is not null from public.order_refunds where id = rid), 'legacy: choice link';
end $$;
rollback;

-- rule 3: RTO received records only; check restocks what staff accept and refunds every unit
begin;
do $$
declare
  s record := pg_temp.paid_order(3);
  awb text;
  rid uuid;
begin
  perform public.online_order_set_availability(s.o_id, s.i_id, 3, null);
  perform pg_temp.pack(s.o_id);
  select o.awb into awb from public.orders o where id = s.o_id;
  perform public.online_order_apply_tracking(awb, 'shipped', '{"shipment_status_id":6}');
  perform public.online_order_apply_tracking(awb, 'rto', '{"shipment_status_id":9}');
  assert pg_temp.stock(s.v_id) = 7, 'stock before';
  begin
    perform public.online_order_rto_check(s.o_id, null, '[]'::jsonb, null);
    assert false, 'check before received';
  exception when raise_exception then null;
  end;
  assert public.online_order_rto_received(s.o_id, null) is null, 'no refund yet';
  assert (select status from public.orders where id = s.o_id) = 'rto_received', 'status';
  assert pg_temp.stock(s.v_id) = 7 and not exists (select 1 from public.order_refunds where order_id = s.o_id), 'nothing done';
  begin  -- short without a note
    perform public.online_order_rto_check(s.o_id, null,
      jsonb_build_array(jsonb_build_object('item_id', s.i_id, 'received_units', 3, 'restock_units', 2)), null);
    assert false, 'short without note';
  exception when raise_exception then null;
  end;
  begin  -- restock more than received
    perform public.online_order_rto_check(s.o_id, null,
      jsonb_build_array(jsonb_build_object('item_id', s.i_id, 'received_units', 1, 'restock_units', 2)), 'x');
    assert false, 'restock > received';
  exception when raise_exception then null;
  end;
  rid := public.online_order_rto_check(s.o_id, null,
    jsonb_build_array(jsonb_build_object('item_id', s.i_id, 'received_units', 3, 'restock_units', 2)), 'one torn');
  assert pg_temp.stock(s.v_id) = 9, 'two restocked: ' || pg_temp.stock(s.v_id);
  assert (select units = 3 and shipping_amount = 0 and choice = 'original' and status = 'processing' and token is null
            from public.order_refunds where id = rid), 'all 3 refunded to original';
  assert (select rto_checked_at is not null and rto_check ->> 'note' = 'one torn' from public.orders where id = s.o_id), 'check saved';
  assert pg_temp.initiated_job(rid), 'started job';
  assert public.online_order_rto_check(s.o_id, null, '[]'::jsonb, null) = rid and pg_temp.stock(s.v_id) = 9, 'repeat no-op';
end $$;
rollback;
