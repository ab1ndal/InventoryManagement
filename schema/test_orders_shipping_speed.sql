-- Tests for schema/migration_orders_shipping_speed.sql (express shipping: orders.shipping_speed and
-- the online_order_create shipping rule). Each test is `begin; do $$ ... $$; rollback;`.
-- Run locally:
--   scripts/test-db.sh up
--   scripts/test-db.sh sql <the migrations listed in schema/test_online_orders_gift_code.sql> \
--     schema/migration_online_orders_gift_code.sql schema/migration_online_orders_sr_at_booking.sql \
--     schema/migration_orders_promised_by.sql schema/migration_orders_shipping_speed.sql \
--     schema/test_orders_shipping_speed.sql
--   scripts/test-db.sh down
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function pg_temp.mk_variant(p_price numeric) returns uuid language plpgsql as $$
declare
  v uuid := gen_random_uuid();
  pid text := 'T' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
begin
  insert into public.categories (categoryid, name) values ('Kurti', 'Kurti') on conflict do nothing;
  insert into public.products (productid, name, categoryid, purchaseprice, retailprice)
  values (pid, 'Test Kurti', 'Kurti', p_price / 2, p_price);
  insert into public.productsizecolors (productid, size, color, stock, variantid) values (pid, 'M', 'Red', 5, v);
  return v;
end $$;

-- One unit of a new variant at p_price; p_order is merged over a ship order paying p_shipping.
create function pg_temp.mk_order(p_price numeric, p_shipping numeric, p_order jsonb default '{}'::jsonb)
returns uuid language plpgsql as $$
declare
  v uuid := pg_temp.mk_variant(p_price);
  r record;
begin
  update public.storefront_settings set checkout_live = true where id = 1;
  select * into r from public.online_order_create(
    jsonb_build_object(
      'attempt_key', gen_random_uuid(),
      'contact', jsonb_build_object('name', 'Speed Test', 'phone', '9876543210'),
      'address', jsonb_build_object('name', 'Speed Test', 'phone', '9876543210', 'line1', '1 MG Road',
                                    'city', 'Bengaluru', 'state', 'Karnataka', 'pincode', '560001'),
      'subtotal', p_price, 'shipping', p_shipping, 'gateway_amount', p_price + p_shipping,
      'quoted_courier_id', 44) || p_order,
    jsonb_build_array(jsonb_build_object('variant_id', v, 'qty', 1, 'unit_price', p_price)),
    null);
  return r.order_id;
end $$;

-- Raises unless p_call raises an error whose message contains p_expect.
create function pg_temp.expect_error(p_call text, p_expect text) returns void language plpgsql as $$
begin
  execute p_call;
  raise exception 'expected an error containing "%", got none', p_expect;
exception when others then
  if position(p_expect in sqlerrm) = 0 then
    raise exception 'expected an error containing "%", got "%"', p_expect, sqlerrm;
  end if;
end $$;

-- 1. No speed sent (older edge function) → standard; the free-shipping rule is unchanged.
begin;
do $$
declare v_id uuid;
begin
  v_id := pg_temp.mk_order(1000, 80);
  assert (select shipping_speed from public.orders where id = v_id) = 'standard', 'default standard';
  v_id := pg_temp.mk_order(5000, 0, '{"shipping_speed": "standard"}');
  assert (select (shipping_speed, shipping) = ('standard', 0) from public.orders where id = v_id), 'standard free at 5000';
  perform pg_temp.expect_error($c$ select pg_temp.mk_order(5000, 240, '{"shipping_speed": "standard"}') $c$,
                               'shipping must be free at or above 5000');
  raise notice 'test 1 ok';
end $$;
rollback;

-- 2. Express is stored and charged its rate at any goods value, never free.
begin;
do $$
declare v_id uuid;
begin
  v_id := pg_temp.mk_order(1000, 240, '{"shipping_speed": "express"}');
  assert (select (shipping_speed, shipping, gateway_amount, quoted_courier_id) = ('express', 240, 1240, 44)
            from public.orders where id = v_id), 'express below 5000';
  v_id := pg_temp.mk_order(5000, 240, '{"shipping_speed": "express"}');
  assert (select (shipping_speed, shipping) = ('express', 240) from public.orders where id = v_id), 'express at 5000';
  perform pg_temp.expect_error($c$ select pg_temp.mk_order(5000, 0, '{"shipping_speed": "express"}') $c$,
                               'bad express shipping amount');
  perform pg_temp.expect_error($c$ select pg_temp.mk_order(1000, 99, '{"shipping_speed": "express"}') $c$,
                               'bad express shipping amount');
  raise notice 'test 2 ok';
end $$;
rollback;

-- 3. Unknown speed and express for store pickup are refused; the column refuses other values too.
begin;
do $$
begin
  perform pg_temp.expect_error($c$ select pg_temp.mk_order(1000, 80, '{"shipping_speed": "fast"}') $c$,
                               'bad shipping speed');
  perform pg_temp.expect_error(
    $c$ select pg_temp.mk_order(1000, 0, '{"shipping_speed": "express", "fulfilment": "pickup",
          "address": {"name": "Speed Test", "phone": "9876543210"}}') $c$,
    'express needs delivery');
  perform pg_temp.expect_error(
    $c$ update public.orders set shipping_speed = 'fast' where id = pg_temp.mk_order(1000, 80) $c$,
    'orders_shipping_speed_check');
  raise notice 'test 3 ok';
end $$;
rollback;
