-- Tests for schema/migration_cancel_credit_choice.sql (owner rule 2026-12-12): a shop cancel refunds
-- the original payment; a customer who asks to cancel before shipping may take instant store credit.
-- Each test is begin; do $$ ... $$; rollback;.
-- Run locally:
--   scripts/test-db.sh up
--   scripts/test-db.sh sql <the chain in schema/test_refund_owner_rules.sql, ending with
--     schema/migration_refund_owner_rules.sql> schema/migration_cancel_credit_choice.sql \
--     schema/test_cancel_credit_choice.sql
--   scripts/test-db.sh down
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ---------- fixture helpers (copied from schema/test_refund_owner_rules.sql) ----------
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

create function pg_temp.credit(p_c int) returns numeric language sql as $$
  select round(store_credit::numeric, 2) from public.customers where customerid = p_c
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


create function pg_temp.completed_job(p_refund uuid) returns boolean language sql as $$
  select exists (select 1 from public.order_jobs where kind = 'refund_notify' and ref_id = p_refund::text || ':completed')
$$;

-- paid order bought by a registered customer (credit lands on the account): order id, customer id
create function pg_temp.customer_order(p_phone text, out o_id uuid, out c_id int) language plpgsql as $$
declare
  v uuid := pg_temp.mk_variant(1000, 5);
  r record;
begin
  c_id := pg_temp.mk_customer(0, p_phone);
  perform pg_temp.go_live();
  select * into r from pg_temp.mk_order(jsonb_build_array(jsonb_build_object('v', v, 'qty', 1)),
    jsonb_build_object('auth_user', pg_temp.auth_of(c_id)));
  perform pg_temp.pay(r.order_ref);
  o_id := r.order_id;
end $$;

-- grants: both forms service only
begin;
do $$
begin
  assert not has_function_privilege('authenticated', 'public.online_order_cancel(uuid,uuid,text,text,text)', 'execute'), 'new form service only';
  assert not has_function_privilege('anon', 'public.online_order_cancel(uuid,uuid,text,text,text)', 'execute'), 'new form not anon';
  assert has_function_privilege('service_role', 'public.online_order_cancel(uuid,uuid,text,text,text)', 'execute'), 'service new form';
  assert has_function_privilege('service_role', 'public.online_order_cancel(uuid,uuid,text)', 'execute'), 'service old form';
  assert not has_function_privilege('authenticated', 'public.online_order_cancel(uuid,uuid,text)', 'execute'), 'old form service only';
end $$;
rollback;

-- customer asks before shipping, takes store credit: settled at once, completed email, no "refund started"
begin;
do $$
declare
  s record := pg_temp.customer_order('+919888810001');
  total numeric := (select gateway_amount from public.orders where id = s.o_id);
  rid uuid;
  rf public.order_refunds;
  ev jsonb;
begin
  rid := public.online_order_cancel(s.o_id, null, 'customer changed mind', 'customer', 'store_credit');
  select * into rf from public.order_refunds where id = rid;
  assert rf.choice = 'store_credit' and rf.status = 'completed' and rf.token is null,
    'credit refund: ' || row_to_json(rf)::text;
  assert pg_temp.credit(s.c_id) = total, 'credit on account: ' || pg_temp.credit(s.c_id) || ' of ' || total;
  assert not exists (select 1 from public.order_refund_legs where refund_id = rid and status <> 'completed'), 'all legs done';
  assert not exists (select 1 from public.order_refund_legs where refund_id = rid and destination = 'original'), 'nothing to gateway';
  assert pg_temp.completed_job(rid), 'store credit email job';
  assert not pg_temp.initiated_job(rid), 'no refund started email';
  assert (select status from public.orders where id = s.o_id) = 'cancelled', 'cancelled';
  select data into ev from public.order_events where order_id = s.o_id and kind = 'cancelled';
  assert ev ->> 'requested_by' = 'customer' and ev ->> 'refund_choice' = 'store_credit', 'event: ' || ev::text;
end $$;
rollback;

-- customer credit through the staff claim from processed (stock confirmed, no shipper booked)
begin;
do $$
declare
  s record := pg_temp.customer_order('+919888810002');
  rid uuid;
begin
  update public.orders set status = 'processed' where id = s.o_id;
  assert (public.online_order_claim(s.o_id, 'cancel', null, 'op-c') ->> 'claimed')::boolean, 'claimed';
  rid := public.online_order_cancel(s.o_id, null, 'customer asked', 'customer', 'store_credit');
  assert (select choice = 'store_credit' and status = 'completed' from public.order_refunds where id = rid), 'credit after claim';
end $$;
rollback;

-- customer asks for the original payment: same as a shop cancel, recorded as the customer's
begin;
do $$
declare
  s record := pg_temp.paid_order(1);
  rid uuid;
begin
  rid := public.online_order_cancel(s.o_id, null, 'customer asked', 'customer', 'original');
  assert (select choice = 'original' and status = 'processing' from public.order_refunds where id = rid), 'original';
  assert pg_temp.initiated_job(rid), 'refund started job';
  assert (select data ->> 'requested_by' from public.order_events where order_id = s.o_id and kind = 'cancelled') = 'customer', 'who asked';
end $$;
rollback;

-- shipped order: credit refused (and cancel too)
begin;
do $$
declare
  s record := pg_temp.customer_order('+919888810003');
  msg text;
begin
  update public.orders set status = 'shipped' where id = s.o_id;
  begin
    perform public.online_order_cancel(s.o_id, null, 'customer asked', 'customer', 'store_credit');
    raise exception 'expected refusal';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg like 'cancel is only allowed for paid orders%', msg;
  end;
  -- a cancel claimed from a shipped status (never granted by the claim) still gets no credit
  update public.orders set status = 'cancelling', op_action = 'cancel', op_key = 'op-x' where id = s.o_id;
  perform public._online_event(s.o_id, 'claimed', 'shipped', 'cancelling', null, '{"action":"cancel","op_key":"op-x"}');
  begin
    perform public.online_order_cancel(s.o_id, null, 'customer asked', 'customer', 'store_credit');
    raise exception 'expected refusal';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg like 'store credit is only offered before the order ships%', msg;
  end;
  assert not exists (select 1 from public.order_refunds where order_id = s.o_id), 'no refund made';
  assert pg_temp.credit(s.c_id) = 0, 'no credit';
end $$;
rollback;

-- shop cancel → original payment; shop cannot pick store credit; bad values refused
begin;
do $$
declare
  s record := pg_temp.paid_order(1);
  rid uuid;
  msg text;
begin
  begin
    perform public.online_order_cancel(s.o_id, null, 'out of stock', 'shop', 'store_credit');
    raise exception 'expected refusal';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg like 'store credit is only for a cancel the customer asked for%', msg;
  end;
  begin
    perform public.online_order_cancel(s.o_id, null, 'x', 'staff', 'original');
    raise exception 'expected refusal';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg like 'requested_by must be shop or customer%', msg;
  end;
  begin
    perform public.online_order_cancel(s.o_id, null, 'x', 'customer', 'credit');
    raise exception 'expected refusal';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg like 'refund choice must be original or store_credit%', msg;
  end;
  rid := public.online_order_cancel(s.o_id, null, 'out of stock', 'shop', 'original');
  assert (select choice = 'original' and status = 'processing' and token is null from public.order_refunds where id = rid), 'original';
  assert pg_temp.initiated_job(rid), 'refund started job';
  assert not pg_temp.completed_job(rid), 'not completed yet';
end $$;
rollback;

-- old 3-arg form: shop cancel to the original payment
begin;
do $$
declare
  s record := pg_temp.paid_order(1);
  rid uuid;
  ev jsonb;
begin
  rid := public.online_order_cancel(s.o_id, null, 'test');
  assert (select choice from public.order_refunds where id = rid) = 'original', 'original';
  select data into ev from public.order_events where order_id = s.o_id and kind = 'cancelled';
  assert ev ->> 'requested_by' = 'shop' and ev ->> 'refund_choice' = 'original', 'event: ' || ev::text;
end $$;
rollback;

-- repeat call returns the same refund, makes nothing new (even with a different choice)
begin;
do $$
declare
  s record := pg_temp.customer_order('+919888810004');
  rid uuid;
  c numeric;
begin
  rid := public.online_order_cancel(s.o_id, null, 'customer asked', 'customer', 'store_credit');
  c := pg_temp.credit(s.c_id);
  assert public.online_order_cancel(s.o_id, null, 'customer asked', 'customer', 'store_credit') = rid, 'same refund';
  assert public.online_order_cancel(s.o_id, null, 'again', 'shop', 'original') = rid, 'same refund, other args';
  assert (select count(*) from public.order_refunds where order_id = s.o_id) = 1, 'one refund';
  assert pg_temp.credit(s.c_id) = c, 'credit not added twice';
  assert (select count(*) from public.order_events where order_id = s.o_id and kind = 'cancelled') = 1, 'one cancel event';
end $$;
rollback;
