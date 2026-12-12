-- Tests for schema/migration_exchange_record_restock.sql: exchange_record's optional p_restock.
-- Left out or true, the returned pieces go back in stock exactly as before; false (staff already
-- put them back by hand) moves no stock but records the exchange, its credit and every refusal
-- as before. The whole file is one transaction that always rolls back, and its final select
-- returns only pass and fail counts. A failed check also raises a WARNING naming it.
-- Run locally (the chain in tasks/manual-item-stock-plan.md section 6, then
-- schema/migration_manual_item_stock.sql, schema/migration_exchange_fractional_qty.sql, then):
--   scripts/test-db.sh sql schema/migration_exchange_record_restock.sql schema/test_exchange_record_restock.sql
-- Before the migration it fails (no restocked column, no p_restock).
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create temp table _rs_checks (label text not null, passed boolean not null) on commit drop;
grant all on _rs_checks to authenticated;

create function pg_temp.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  insert into _rs_checks values (p_label, coalesce(p_cond, false));
  if p_cond is not true then
    raise warning 'FAIL: %', p_label;
  end if;
end $$;

create function pg_temp.k(p_n int) returns uuid language sql as $$
  select ('e0fa7000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create function pg_temp.admin_id() returns uuid language sql as $$ select 'e0fa7000-0000-4000-8000-a00000000004'::uuid $$;
create function pg_temp.v1() returns uuid language sql as $$ select 'e0fa7000-0000-4000-8000-100000000031'::uuid $$;

-- Runs p_sql as an admin through the API would: 'ok', the P0001 error text, or the SQLSTATE.
create function pg_temp.as_admin(p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', pg_temp.admin_id(), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql;
  perform set_config('role', 'none', true);
  return 'ok';
exception when others then
  return case when sqlstate = 'P0001' then sqlerrm else sqlstate end;
end $$;

-- The same for an RPC returning jsonb; raises on error.
create function pg_temp.rpc(p_sql text) returns jsonb language plpgsql as $$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', pg_temp.admin_id(), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into r;
  perform set_config('role', 'none', true);
  return r;
end $$;

-- A line as buildBillItemsPayload makes it, ₹100 a unit. p_code is a manual item (no variant), or
-- null for the fixture variant.
create function pg_temp.line(p_code text, p_qty numeric, p_unit text default 'piece') returns jsonb
language sql as $$
  select jsonb_build_object('billid', null, 'quantity', p_qty, 'mrp', 100,
    'variantid', case when p_code is null then pg_temp.v1() end, 'product_name', 'RSQ item',
    'product_code', coalesce(p_code, 'RSQP1'), 'category', null, 'cost_price', 40,
    'alteration_charge', 0, 'discount_total', 0, 'subtotal', 100 * p_qty, 'gst_rate', null,
    'gst_amount', 0, 'total', 100 * p_qty, 'stitch_type', 'unstitched', 'unit_type', p_unit,
    'salesperson_id', null)
$$;

-- bill_save finalize_create, paid in full; returns the billid.
create function pg_temp.sell(p_key int, p_lines jsonb) returns int language sql as $$
  select (pg_temp.rpc(format('select public.bill_save(%L, %L, %L)', pg_temp.k(p_key), 'finalize_create',
    jsonb_build_object(
      'bill', jsonb_build_object('customerid', -9741, 'notes', 'RSQ', 'document_type', 'bos',
        'totalamount', t.total, 'gst_total', 0, 'discount_total', 0, 'taxable_total', t.total,
        'paymentstatus', 'finalized', 'finalized', true, 'payment_amount', t.total,
        'net_amount', t.total, 'salesmethodid', -9741, 'orderdate', '2026-11-20T00:00:00+05:30'),
      'items', p_lines, 'skip_stock', false, 'first_payment', null))) ->> 'billid')::int
  from (select sum((l ->> 'total')::numeric) as total from jsonb_array_elements(p_lines) l) t
$$;

create function pg_temp.line_id(p_b int, p_code text) returns int language sql as $$
  select min(bill_item_id) from public.bill_items where billid = p_b and product_code = p_code
$$;
create function pg_temp.items(p_b int, p_code text, p_qty numeric, p_credit numeric) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('bill_item_id', pg_temp.line_id(p_b, p_code), 'quantity', p_qty,
    'credit_amount', p_credit, 'reason', 'RSQ', 'product_name', 'RSQ item', 'product_code', p_code))
$$;
-- exchange_record for one line of bill p_b, as the Exchange page sends it (three arguments).
create function pg_temp.ret(p_b int, p_code text, p_qty numeric, p_credit numeric) returns text language sql as $$
  select pg_temp.as_admin(format('select public.exchange_record(%s, -9741, %L)', p_b,
    pg_temp.items(p_b, p_code, p_qty, p_credit)))
$$;
-- The same with p_restock, by name as PostgREST sends it.
create function pg_temp.ret_r(p_b int, p_code text, p_qty numeric, p_credit numeric, p_restock boolean) returns text language sql as $$
  select pg_temp.as_admin(format(
    'select public.exchange_record(p_billid => %s, p_customerid => -9741, p_items => %L, p_restock => %s)',
    p_b, pg_temp.items(p_b, p_code, p_qty, p_credit), coalesce(p_restock::text, 'null')))
$$;
-- The last exchanges row on the line.
create function pg_temp.last_row(p_b int, p_code text) returns public.exchanges language sql as $$
  select * from public.exchanges where original_bill_item_id = pg_temp.line_id(p_b, p_code)
   order by exchangeid desc limit 1
$$;
create function pg_temp.stock(p_code text) returns numeric language sql as $$
  select stock from public.manual_items where manual_item_id = p_code
$$;
create function pg_temp.vstock() returns numeric language sql as $$
  select stock from public.productsizecolors where variantid = pg_temp.v1()
$$;
-- Quantity and credit already returned from the line.
create function pg_temp.returned(p_b int, p_code text) returns numeric language sql as $$
  select coalesce(sum(quantity), 0) from public.exchanges where original_bill_item_id = pg_temp.line_id(p_b, p_code)
$$;
create function pg_temp.credited(p_b int, p_code text) returns numeric language sql as $$
  select coalesce(sum(credit_amount), 0) from public.exchanges where original_bill_item_id = pg_temp.line_id(p_b, p_code)
$$;

-- ---------- fixtures: all created here, gone at rollback ----------
do $$
begin
  insert into auth.users (id, email) values (pg_temp.admin_id(), 'rsq-admin@example.invalid');
  insert into public.profiles (id, email, role, is_active)
  values (pg_temp.admin_id(), 'rsq-admin@example.invalid', 'admin', true)
  on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;
  insert into public.customers (customerid, customer_ulid, first_name, store_credit)
  values (-9741, 'RSQFIXTURE0000000000000001', 'Fixture', 0);
  insert into public.salesmethods (salesmethodid, methodname) values (-9741, 'RSQ cash');
  insert into public.categories (categoryid, name) values ('RSQ', 'RSQ fixture') on conflict do nothing;
  if to_regclass('public.colors') is not null then
    execute $q$insert into public.colors (code) values ('RSQ') on conflict do nothing$q$;
  end if;
  if to_regclass('public.sizes') is not null then
    execute $q$insert into public.sizes (code, label, size_type, sort_order) values ('RSQ', 'RSQ', 'special', 0)
                on conflict do nothing$q$;
  end if;
  insert into public.products (productid, name, purchaseprice, retailprice) values ('RSQP1', 'Fixture', 40, 100);
  insert into public.productsizecolors (productid, size, color, stock, variantid) values
    ('RSQP1', 'RSQ', 'RSQ', 50, pg_temp.v1());
  insert into public.manual_items (manual_item_id, name, categoryid, stock) values
    ('RSQ001', 'Piece default', 'RSQ', 3), ('RSQ002', 'Piece by hand', 'RSQ', 3),
    ('RSQF01', 'Fabric by hand', 'RSQ', 2.5), ('RSQ003', 'Piece cancel', 'RSQ', 2);
end $$;
grant select, insert, update, delete on public.bills, public.bill_payments, public.bill_items,
  public.exchanges, public.manual_items to authenticated;
grant usage on sequence public.bill_payments_payment_id_seq, public.orderitems_orderitemid_seq,
  public.returns_returnid_seq to authenticated;

-- ---------- 1. Column and signature ----------
do $$
begin
  perform pg_temp.ok('1 exchanges.restocked is a nullable boolean',
    (select data_type = 'boolean' and is_nullable = 'YES' from information_schema.columns
      where table_schema = 'public' and table_name = 'exchanges' and column_name = 'restocked'));
  perform pg_temp.ok('1 one exchange_record, 5 arguments, security definer',
    (select count(*) = 1 and bool_and(prosecdef)
           and bool_and(pg_get_function_identity_arguments(oid) like '%p_restock boolean')
       from pg_proc where proname = 'exchange_record' and pronamespace = 'public'::regnamespace));
  perform pg_temp.ok('1 execute for authenticated and service_role, not anon',
    has_function_privilege('authenticated', 'public.exchange_record(int, int, jsonb, timestamp, boolean)', 'execute')
    and has_function_privilege('service_role', 'public.exchange_record(int, int, jsonb, timestamp, boolean)', 'execute')
    and not has_function_privilege('anon', 'public.exchange_record(int, int, jsonb, timestamp, boolean)', 'execute'));
end $$;

-- ---------- 2. Left out: restocks as before (3 and 4 arguments) ----------
do $$
declare
  b int := pg_temp.sell(1, jsonb_build_array(pg_temp.line('RSQ001', 3)));
  bv int := pg_temp.sell(2, jsonb_build_array(pg_temp.line(null, 2)));
  v numeric := pg_temp.vstock();
begin
  perform pg_temp.ok('2 sold 3 pieces (3 -> 0)', pg_temp.stock('RSQ001') = 0);
  perform pg_temp.ok('2 3-argument call accepted', pg_temp.ret(b, 'RSQ001', 1, 100) = 'ok');
  perform pg_temp.ok('2 manual item restocked (0 -> 1), row restocked true',
    pg_temp.stock('RSQ001') = 1 and (pg_temp.last_row(b, 'RSQ001')).restocked is true);
  perform pg_temp.ok('2 4-argument call (return date) accepted',
    pg_temp.as_admin(format('select public.exchange_record(%s, -9741, %L, %L)', bv,
      pg_temp.items(bv, 'RSQP1', 1, 100), '2026-11-21T12:00:00')) = 'ok');
  perform pg_temp.ok('2 variant restocked (+1), row dated and restocked true',
    pg_temp.vstock() = v + 1 and (pg_temp.last_row(bv, 'RSQP1')).restocked is true
    and (pg_temp.last_row(bv, 'RSQP1')).returndate = '2026-11-21 12:00:00');
  perform pg_temp.ok('2 p_restock true by name restocks too',
    pg_temp.ret_r(b, 'RSQ001', 1, 100, true) = 'ok' and pg_temp.stock('RSQ001') = 2);
end $$;

-- ---------- 3. p_restock false: exchange recorded, no stock moved ----------
do $$
declare
  b int := pg_temp.sell(3, jsonb_build_array(pg_temp.line('RSQ002', 3), pg_temp.line('RSQF01', 2.5, 'meter')));
  bv int := pg_temp.sell(4, jsonb_build_array(pg_temp.line(null, 2)));
  v numeric := pg_temp.vstock();
  ids int[];
  x public.exchanges;
begin
  perform pg_temp.ok('3 manual piece: accepted', pg_temp.ret_r(b, 'RSQ002', 1, 100, false) = 'ok');
  x := pg_temp.last_row(b, 'RSQ002');
  perform pg_temp.ok('3 manual piece: stock unchanged (0)', pg_temp.stock('RSQ002') = 0);
  perform pg_temp.ok('3 manual piece: row with quantity 1, credit 100, restocked false',
    x.quantity = 1 and x.credit_amount = 100 and x.restocked is false and x.customerid = -9741);
  perform pg_temp.ok('3 fabric whole line: accepted, stock unchanged',
    pg_temp.ret_r(b, 'RSQF01', 2.5, 250, false) = 'ok' and pg_temp.stock('RSQF01') = 0
    and pg_temp.returned(b, 'RSQF01') = 2.5);
  perform pg_temp.ok('3 variant: accepted, stock unchanged, restocked false',
    pg_temp.ret_r(bv, 'RSQP1', 1, 100, false) = 'ok' and pg_temp.vstock() = v
    and (pg_temp.last_row(bv, 'RSQP1')).restocked is false);
  -- 4 arguments plus p_restock, positionally, as the CLI could send it.
  perform pg_temp.ok('3 five positional arguments accepted',
    pg_temp.as_admin(format('select public.exchange_record(%s, -9741, %L, %L, false)', bv,
      pg_temp.items(bv, 'RSQP1', 1, 100), '2026-11-21T12:00:00')) = 'ok' and pg_temp.vstock() = v);
end $$;

-- ---------- 4. p_restock false: every refusal still applies, nothing written ----------
do $$
declare
  b int := pg_temp.sell(5, jsonb_build_array(pg_temp.line('RSQ002', 1), pg_temp.line('RSQF01', 2.5, 'meter')));
  n int;
begin
  select count(*) into n from public.exchanges;
  perform pg_temp.ok('4 credit over the line cap refused', pg_temp.ret_r(b, 'RSQ002', 1, 100.01, false) = 'EXCHANGE_OVER_LINE');
  perform pg_temp.ok('4 part of a metre line refused', pg_temp.ret_r(b, 'RSQF01', 1, 100, false) = 'EXCHANGE_WHOLE_LINE');
  perform pg_temp.ok('4 a fraction of a piece refused', pg_temp.ret_r(b, 'RSQ002', 0.5, 50, false) = 'EXCHANGE_WHOLE_LINE');
  perform pg_temp.ok('4 more than sold refused', pg_temp.ret_r(b, 'RSQ002', 2, 100, false) like 'item % already returned%');
  perform pg_temp.ok('4 null p_restock refused', pg_temp.ret_r(b, 'RSQ002', 1, 100, null) like '%p_restock must be true or false');
  perform pg_temp.ok('4 nothing written by the refusals', (select count(*) from public.exchanges) = n);
  perform pg_temp.ok('4 returned once by hand, then a second return refused',
    pg_temp.ret_r(b, 'RSQ002', 1, 100, false) = 'ok'
    and pg_temp.ret(b, 'RSQ002', 1, 0) like 'item % already returned%');
end $$;

-- ---------- 5. Put back by hand, recorded without restock, then the bill cancelled ----------
-- The hand edit stands in for exchange_record's restock: cancel gives back only what was not
-- exchanged, so each piece is counted once.
do $$
declare
  b int := pg_temp.sell(6, jsonb_build_array(pg_temp.line('RSQ003', 2)));
  r jsonb;
begin
  perform pg_temp.ok('5 sold 2 (2 -> 0)', pg_temp.stock('RSQ003') = 0);
  update public.manual_items set stock = stock + 1 where manual_item_id = 'RSQ003';  -- staff, by hand
  perform pg_temp.ok('5 recorded without restock, stock stays 1',
    pg_temp.ret_r(b, 'RSQ003', 1, 100, false) = 'ok' and pg_temp.stock('RSQ003') = 1);
  r := pg_temp.rpc(format('select public.bill_cancel(%L, %s, %L, %L)', pg_temp.k(7), b, 'return_payment',
    (select jsonb_build_object('expect', jsonb_build_object('finalized', x.finalized, 'paymentstatus', x.paymentstatus))
       from public.bills x where x.billid = b)));
  perform pg_temp.ok('5 cancel gives back the 1 not exchanged (1 -> 2)', pg_temp.stock('RSQ003') = 2);
end $$;

select count(*) filter (where passed) as pass, count(*) filter (where not passed) as fail from _rs_checks;
rollback;
