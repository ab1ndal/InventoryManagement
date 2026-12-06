-- Tests for schema/migration_bill_delete_draft.sql. The whole file is one transaction that always
-- rolls back, it creates its own fixtures, and its final select returns only pass and fail counts.
-- A failed check also raises a WARNING naming that check.
-- Run locally (the chain in schema/test_bill_cancel.sql, then the later bill migrations):
--   scripts/test-db.sh sql <that chain> schema/migration_bill_status_states.sql \
--     schema/migration_manual_item_stock.sql schema/migration_bill_delete_draft.sql \
--     schema/test_bill_delete_draft.sql
-- On production, after applying the migration inside the same rollback (see the PR):
--   supabase db query --linked -f schema/test_bill_delete_draft.sql
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create temp table _bdd_checks (label text not null, passed boolean not null) on commit drop;

create function pg_temp.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  insert into _bdd_checks values (p_label, coalesce(p_cond, false));
  if p_cond is not true then
    raise warning 'FAIL: %', p_label;
  end if;
end $$;

create function pg_temp.admin_id() returns uuid language sql as $$ select 'bdd0c000-0000-4000-8000-a00000000001'::uuid $$;
create function pg_temp.customer_id() returns uuid language sql as $$ select 'bdd0c000-0000-4000-8000-a00000000002'::uuid $$;
create function pg_temp.v1() returns uuid language sql as $$ select 'bdd0c000-0000-4000-8000-100000000001'::uuid $$;
create function pg_temp.v2() returns uuid language sql as $$ select 'bdd0c000-0000-4000-8000-100000000002'::uuid $$;

-- Calls the RPC the way PostgREST would: JWT claims set, role switched only for the call.
create function pg_temp.call(p_billid int, p_uid uuid default null, p_role text default 'authenticated')
returns jsonb language plpgsql as $$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', coalesce(p_uid, pg_temp.admin_id()), 'role', p_role)::text, true);
  perform set_config('role', p_role, true);
  r := public.bill_delete_draft(p_billid);
  perform set_config('role', 'none', true);
  return r;
end $$;

-- 'ok', the P0001 error code, or the SQLSTATE. The error undoes the call and the role switch.
create function pg_temp.try(p_billid int, p_uid uuid default null, p_role text default 'authenticated')
returns text language plpgsql as $$
begin
  perform pg_temp.call(p_billid, p_uid, p_role);
  return 'ok';
exception when others then
  return case when sqlstate = 'P0001' then sqlerrm else sqlstate end;
end $$;

create function pg_temp.stock(p_v uuid) returns numeric language sql as $$
  select stock from public.productsizecolors where variantid = p_v
$$;

create function pg_temp.manual_stock(p_code text) returns numeric language sql as $$
  select stock from public.manual_items where manual_item_id = p_code
$$;

create function pg_temp.exists_bill(p_b int) returns boolean language sql as $$
  select exists (select 1 from public.bills where billid = p_b)
$$;

-- Everything a delete can touch. Compared whole, never output.
create function pg_temp.state() returns jsonb language sql as $$
  select jsonb_build_object(
    'bills', (select jsonb_object_agg(billid, jsonb_build_array(paymentstatus, finalized))
                from public.bills where notes like 'BDD%'),
    'items', (select count(*) from public.bill_items where product_name = 'BDD item'),
    'people', (select count(*) from public.bill_salespersons where salesperson_id = -9301),
    'photos', (select count(*) from public.bill_slip_photos p join public.bills b using (billid)
                where b.notes like 'BDD%'),
    'stock', (select jsonb_object_agg(variantid, stock) from public.productsizecolors where productid like 'BDD%'),
    'manual', (select jsonb_object_agg(manual_item_id, stock) from public.manual_items where manual_item_id like 'BDD%'),
    'vouchers', (select jsonb_object_agg(voucher_id, jsonb_build_array(redeemed, redeemed_billid))
                   from public.vouchers where voucher_id like 'BDD%'),
    'exchanges', (select jsonb_object_agg(exchangeid, new_billid) from public.exchanges
                   where exchangeid between -9399 and -9301),
    'usage', (select count(*) from public.discount_usage where customerid = -9301),
    'moves', (select count(*) from public.bill_stock_moves where reason = 'bill_delete_draft'))
$$;

-- A bill written straight to the table, as the screen and CLI save a draft. A line is a variant
-- ({v, qty}) or a manual item ({code, qty}); every line has the fixture salesperson.
create function pg_temp.bill(p_finalized boolean, p_status text, p_stock_reduced boolean, p_lines jsonb,
                             p_extra jsonb default '{}')
returns int language plpgsql as $$
declare
  b int;
  l jsonb;
begin
  insert into public.bills (customerid, notes, totalamount, paymentstatus, finalized, payment_amount,
                            store_credit_used, stock_reduced, saleslocationid, salesmethodid)
  values (-9301, 'BDD', 1000, p_status, p_finalized, 500,
          coalesce((p_extra ->> 'store_credit_used')::numeric, 0),
          p_stock_reduced, -9301, -9301)
  returning billid into b;
  for l in select * from jsonb_array_elements(p_lines) loop
    insert into public.bill_items (billid, quantity, mrp, variantid, product_code, product_name,
                                   subtotal, gst_amount, total, salesperson_id)
    values (b, (l ->> 'qty')::numeric, 1000, (l ->> 'v')::uuid, l ->> 'code', 'BDD item', 1000, 0, 1000, -9301);
  end loop;
  insert into public.bill_salespersons (billid, salesperson_id) values (b, -9301);
  return b;
end $$;

create function pg_temp.line(p_v uuid, p_qty numeric) returns jsonb language sql as $$
  select jsonb_build_object('v', p_v, 'qty', p_qty)
$$;
create function pg_temp.mline(p_code text, p_qty numeric) returns jsonb language sql as $$
  select jsonb_build_object('code', p_code, 'qty', p_qty)
$$;

-- ---------- fixtures: all created here, gone at rollback ----------
do $$
begin
  insert into auth.users (id, email) values
    (pg_temp.admin_id(), 'bdd-admin@example.invalid'),
    (pg_temp.customer_id(), 'bdd-customer@example.invalid');
  insert into public.profiles (id, email, role, is_active) values
    (pg_temp.admin_id(), 'bdd-admin@example.invalid', 'admin', true),
    (pg_temp.customer_id(), 'bdd-customer@example.invalid', 'user', true)
  on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;

  insert into public.customers (customerid, customer_ulid, first_name, store_credit)
  values (-9301, 'BDDFIXTURE0000000000000001', 'Fixture', 0);
  insert into public.salesmethods (salesmethodid, methodname) values (-9301, 'BDD method');
  insert into public.saleslocations (saleslocationid, locationname) values (-9301, 'BDD location');
  insert into public.salespersons (salesperson_id, name) values (-9301, 'BDD person');
  insert into public.discounts (code, type, value) values ('BDD', 'flat', 10);
  insert into public.categories (categoryid, name) values ('BDD', 'BDD fixture') on conflict do nothing;

  if to_regclass('public.colors') is not null then
    execute $q$insert into public.colors (code) values ('BDD'), ('BDD2') on conflict do nothing$q$;
  end if;
  if to_regclass('public.sizes') is not null then
    execute $q$insert into public.sizes (code, label, size_type, sort_order) values ('BDD', 'BDD', 'special', 0)
                on conflict do nothing$q$;
  end if;
  insert into public.products (productid, name, purchaseprice, retailprice) values ('BDDP1', 'Fixture', 400, 1000);
  insert into public.productsizecolors (productid, size, color, stock, variantid) values
    ('BDDP1', 'BDD', 'BDD', 10, pg_temp.v1()),
    ('BDDP1', 'BDD', 'BDD2', 10, pg_temp.v2());
  insert into public.manual_items (manual_item_id, name, categoryid, stock) values
    ('BDD001', 'Piece', 'BDD', 0), ('BDDF01', 'Fabric', 'BDD', 2.5);
  insert into public.vouchers (voucher_id, customerid, expiry_date, value) values
    ('BDD-V', -9301, current_date + 30, 100);
end $$;

-- ---------- access ----------
do $$
declare
  b int := pg_temp.bill(false, 'draft', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 1)));
  before jsonb := pg_temp.state();
begin
  perform pg_temp.ok('anon refused', pg_temp.try(b, null, 'anon') = '42501');
  perform pg_temp.ok('shopper refused', pg_temp.try(b, pg_temp.customer_id()) = '42501');
  perform pg_temp.ok('access: nothing changed', pg_temp.state() = before and pg_temp.exists_bill(b));
end $$;

-- ---------- draft with stocked lines: stock back, every row gone ----------
do $$
declare
  b int := pg_temp.bill(false, 'draft', true,
    jsonb_build_array(pg_temp.line(pg_temp.v1(), 2), pg_temp.line(pg_temp.v1(), 1), pg_temp.line(pg_temp.v2(), 1)));
  s1 numeric := pg_temp.stock(pg_temp.v1());
  s2 numeric := pg_temp.stock(pg_temp.v2());
  r jsonb;
begin
  insert into public.bill_slip_photos (billid, uploaded_by) values (b, pg_temp.admin_id());
  update public.vouchers set redeemed = true, redeemed_at = now(), redeemed_billid = b where voucher_id = 'BDD-V';
  insert into public.exchanges (exchangeid, quantity, customerid, credit_amount, new_billid)
  values (-9301, 1, -9301, 100, b);
  insert into public.discount_usage (customerid, code, billid) values (-9301, 'BDD', b);

  r := pg_temp.call(b);
  perform pg_temp.ok('draft deleted', not pg_temp.exists_bill(b));
  perform pg_temp.ok('stock back summed per variant',
    pg_temp.stock(pg_temp.v1()) = s1 + 3 and pg_temp.stock(pg_temp.v2()) = s2 + 1);
  perform pg_temp.ok('one move per variant', (select count(*) = 2 and sum(delta) = 4
      from public.bill_stock_moves where billid = b and reason = 'bill_delete_draft'));
  perform pg_temp.ok('lines gone', not exists (select 1 from public.bill_items where billid = b));
  perform pg_temp.ok('salespersons gone', not exists (select 1 from public.bill_salespersons where billid = b));
  perform pg_temp.ok('slip photo rows gone', not exists (select 1 from public.bill_slip_photos where billid = b));
  perform pg_temp.ok('voucher released',
    (select not redeemed and redeemed_billid is null from public.vouchers where voucher_id = 'BDD-V'));
  perform pg_temp.ok('exchange credit released',
    (select new_billid is null from public.exchanges where exchangeid = -9301));
  perform pg_temp.ok('discount usage removed',
    not exists (select 1 from public.discount_usage where customerid = -9301 and code = 'BDD'));
  perform pg_temp.ok('result', (r ->> 'billid')::int = b and jsonb_array_length(r -> 'stock') = 2
      and (r ->> 'exchanges_released')::int = 1 and (r ->> 'voucher_released')::boolean);

  perform pg_temp.ok('second delete: not found', pg_temp.try(b) = 'BILL_NOT_FOUND');
  perform pg_temp.ok('second delete: stock not back twice',
    pg_temp.stock(pg_temp.v1()) = s1 + 3 and pg_temp.stock(pg_temp.v2()) = s2 + 1);
end $$;

-- ---------- manual lines (piece and fabric by the metre) ----------
do $$
declare
  b int := pg_temp.bill(false, 'draft', true,
    jsonb_build_array(pg_temp.mline('BDD001', 1), pg_temp.mline('BDDF01', 1.5), pg_temp.mline('NOTMANUAL', 1),
                      pg_temp.line(pg_temp.v1(), 1)));
  m1 numeric := pg_temp.manual_stock('BDD001');
  f1 numeric := pg_temp.manual_stock('BDDF01');
  s1 numeric := pg_temp.stock(pg_temp.v1());
  r jsonb;
begin
  r := pg_temp.call(b);
  perform pg_temp.ok('manual: deleted', not pg_temp.exists_bill(b));
  perform pg_temp.ok('manual: piece back', pg_temp.manual_stock('BDD001') = m1 + 1);
  perform pg_temp.ok('manual: fabric back exactly', pg_temp.manual_stock('BDDF01') = f1 + 1.5);
  perform pg_temp.ok('manual: variant back too', pg_temp.stock(pg_temp.v1()) = s1 + 1);
  perform pg_temp.ok('manual: unknown code moves nothing and is not listed',
    jsonb_array_length(r -> 'stock') = 3
    and not exists (select 1 from jsonb_array_elements(r -> 'stock') e where e ->> 'manual_item_id' = 'NOTMANUAL'));
end $$;

-- ---------- stock_reduced: false gives nothing back, null (older drafts) gives it back ----------
do $$
declare
  b_false int := pg_temp.bill(false, 'draft', false,
    jsonb_build_array(pg_temp.line(pg_temp.v1(), 1), pg_temp.mline('BDD001', 1)));
  b_null int := pg_temp.bill(false, 'draft', null,
    jsonb_build_array(pg_temp.line(pg_temp.v1(), 1), pg_temp.mline('BDD001', 1)));
  s1 numeric := pg_temp.stock(pg_temp.v1());
  m1 numeric := pg_temp.manual_stock('BDD001');
  r jsonb;
begin
  r := pg_temp.call(b_false);
  perform pg_temp.ok('stock_reduced false: deleted, nothing back', not pg_temp.exists_bill(b_false)
      and pg_temp.stock(pg_temp.v1()) = s1 and pg_temp.manual_stock('BDD001') = m1
      and jsonb_array_length(r -> 'stock') = 0);
  r := pg_temp.call(b_null);
  perform pg_temp.ok('stock_reduced null: deleted, stock back', not pg_temp.exists_bill(b_null)
      and pg_temp.stock(pg_temp.v1()) = s1 + 1 and pg_temp.manual_stock('BDD001') = m1 + 1);
end $$;

-- A draft with moves gives back what the moves took, not its lines.
do $$
declare
  b int := pg_temp.bill(false, 'draft', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 3)));
  s1 numeric := pg_temp.stock(pg_temp.v1());
begin
  insert into public.bill_stock_moves (billid, variantid, delta, stock_after, reason, idempotency_key)
  values (b, pg_temp.v1(), -1, 0, 'bill_save', 'bdd0c000-0000-4000-8000-000000000001');
  perform pg_temp.call(b);
  perform pg_temp.ok('moves: their sum back', pg_temp.stock(pg_temp.v1()) = s1 + 1);
end $$;

-- ---------- refusals before any write ----------
do $$
declare
  b_final int := pg_temp.bill(true, 'finalized', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 1)));
  b_partial int := pg_temp.bill(true, 'partial', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 1)));
  b_credit int := pg_temp.bill(false, 'draft', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 1)),
    '{"store_credit_used": 50}');
  b_online int := pg_temp.bill(false, 'draft', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 1)));
  before jsonb;
begin
  -- A payment on a draft is refused by its own trigger (BILL_NOT_PAYABLE), so only store credit
  -- is set up here to reach BILL_HOLDS_MONEY.
  -- order_ref given so the rolled-back prod run never takes a real WEB- number from the sequence.
  insert into public.orders (order_ref, contact_name, contact_phone, address, subtotal, gateway_amount, bill_id)
  values ('BDD-TEST', 'BDD', '9999999999', '{}'::jsonb, 1000, 1000, b_online);
  before := pg_temp.state();

  perform pg_temp.ok('finalized refused', pg_temp.try(b_final) = 'BILL_NOT_DRAFT');
  perform pg_temp.ok('pending payment refused', pg_temp.try(b_partial) = 'BILL_NOT_DRAFT');
  perform pg_temp.ok('draft with store credit refused', pg_temp.try(b_credit) = 'BILL_HOLDS_MONEY');
  perform pg_temp.ok('website draft refused', pg_temp.try(b_online) = 'BILL_ONLINE');
  perform pg_temp.ok('missing bill refused', pg_temp.try(-1) = 'BILL_NOT_FOUND');
  perform pg_temp.ok('null bill refused', pg_temp.try(null) = 'BILL_BAD_PAYLOAD');
  perform pg_temp.ok('refusals: nothing changed', pg_temp.state() = before);
end $$;

-- A cancelled draft already had its stock back: deleting it would give it back again.
do $$
declare
  b int := pg_temp.bill(false, 'draft', true, jsonb_build_array(pg_temp.line(pg_temp.v1(), 1)));
  before jsonb;
begin
  perform set_config('app.bill_cancel', 'on', true);
  update public.bills set paymentstatus = 'cancelled' where billid = b;
  perform set_config('app.bill_cancel', '', true);
  before := pg_temp.state();
  perform pg_temp.ok('cancelled draft refused', pg_temp.try(b) = 'BILL_NOT_DRAFT');
  perform pg_temp.ok('cancelled draft: nothing changed', pg_temp.state() = before);
end $$;

-- ---------- a failure part way leaves nothing behind ----------
-- The bill delete is the last write, so failing it proves the stock, voucher, exchange, usage,
-- line and salesperson writes all roll back with it. The trigger exists only inside this transaction.
create function pg_temp.fail_delete() returns trigger language plpgsql as $$
begin
  if old.notes = 'BDD fail' then
    raise exception 'injected failure';
  end if;
  return old;
end $$;
create trigger bdd_fail before delete on public.bills for each row execute function pg_temp.fail_delete();

do $$
declare
  b int := pg_temp.bill(false, 'draft', true,
    jsonb_build_array(pg_temp.line(pg_temp.v1(), 1), pg_temp.mline('BDD001', 1)));
  before jsonb;
begin
  update public.bills set notes = 'BDD fail' where billid = b;
  update public.vouchers set redeemed = true, redeemed_at = now(), redeemed_billid = b where voucher_id = 'BDD-V';
  insert into public.discount_usage (customerid, code, billid) values (-9301, 'BDD', b);
  before := pg_temp.state();
  perform pg_temp.ok('injected failure fails the delete', pg_temp.try(b) <> 'ok');
  perform pg_temp.ok('failed delete: nothing changed', pg_temp.state() = before and pg_temp.exists_bill(b));
end $$;
drop trigger bdd_fail on public.bills;

select count(*) filter (where passed) as pass, count(*) filter (where not passed) as fail from _bdd_checks;
rollback;
