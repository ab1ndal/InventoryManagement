-- Tests for schema/migration_dashboard_period.sql. One transaction that always rolls back; it makes
-- its own fixtures and its final select returns only pass and fail counts.
-- Run locally (manual_items is not in the generated harness; variant_costs comes from the cost views):
--   scripts/test-db.sh up
--   scripts/test-db.sh sql schema/migration_product_titles.sql schema/migration_cost_admin_views.sql \
--     schema/manual_items.sql schema/migration_dashboard_period.sql schema/test_dashboard_period.sql
-- On live, dashboard_period also needs a superadmin (migration_superadmin_database_rules.sql).
begin;
set local client_min_messages = warning;

create temp table _dp_checks (label text not null, passed boolean not null) on commit drop;
grant all on _dp_checks to authenticated, anon;

create function pg_temp.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  insert into _dp_checks values (p_label, coalesce(p_cond, false));
  if not coalesce(p_cond, false) then raise warning 'FAIL: %', p_label; end if;
end $$;

create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.ok(text, boolean), pg_temp.as_user(text) to authenticated, anon;

-- Live: bills, bill_items and manual_items are admin_only under row security, with Supabase's
-- default table grants. The harness starts without either.
grant select on public.bills, public.bill_items, public.manual_items, public.profiles to authenticated;
alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.manual_items enable row level security;
create policy admin_only on public.bills using (public.is_admin());
create policy admin_only on public.bill_items using (public.is_admin());
create policy admin_only on public.manual_items using (public.is_admin());

alter table public.profiles disable trigger user;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000d1', 'd1@test.invalid');
insert into public.profiles (id, role, is_active) values ('00000000-0000-4000-8000-0000000000d1', 'superadmin', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;

insert into public.categories (categoryid, name) values ('SA', 'Saree') on conflict do nothing;
insert into public.products (productid, name, categoryid, fabric, purchaseprice, retailprice)
values ('BC2698', 'x', 'SA', 'Silk', 700, 1500);
insert into public.productsizecolors (productid, size, color, stock, variantid)
values ('BC2698', 'M', 'Blue', 1, '00000000-0000-4000-8000-0000000000e1');
insert into public.manual_items (manual_item_id, name, purchase_price) values ('BCX-T1', 'Manual', 300);

-- Period under test: [2026-05-01, 2026-06-01).
insert into public.bills (billid, bill_number, orderdate, finalized, paymentstatus, net_amount, payment_amount, applied_codes) values
  (-801, 'T-801', '2026-05-01 00:00:00', true,  'finalized', 1000, 1000, '{GIFT}'), -- first instant: in
  (-802, 'T-802', '2026-05-31 23:59:59', true,  'partial',   null,  400, '{}'),     -- last second, net null: in, 400
  (-803, 'T-803', '2026-05-10 12:00:00', true,  null,        250,  250, '{}'),     -- legacy null status: in
  (-804, 'T-804', '2026-05-10 12:00:00', true,  'cancelled', 900,  900, '{}'),     -- cancelled: out
  (-805, 'T-805', '2026-05-10 12:00:00', false, 'draft',     800,  800, '{}'),     -- draft: out
  (-806, 'T-806', '2026-06-01 00:00:00', true,  'finalized', 500,  500, '{}'),     -- p_end: out
  (-807, 'T-807', '2026-04-30 23:59:59', true,  'finalized', 500,  500, '{}');     -- before p_start: out

insert into public.bill_items (bill_item_id, billid, quantity, mrp, variantid, product_code, category, discount_total, subtotal, gst_amount, total) values
  (-901, -801, 2, 1500, '00000000-0000-4000-8000-0000000000e1', 'BC2698', 'Saree', 100, 1000, 0, 1000), -- variant cost 700
  (-902, -802, 1, 500,  null,                                   'BCX-T1', 'Saree', 0,   400,  0, 400),  -- manual cost 300
  (-903, -803, 1, 250,  null,                                   'BC2698', 'Saree', 0,   250,  0, 250),  -- no variant: 0
  (-904, -804, 1, 900,  '00000000-0000-4000-8000-0000000000e1', 'BC2698', 'Saree', 0,   900,  0, 900);  -- cancelled bill

select pg_temp.as_user('00000000-0000-4000-8000-0000000000d1');
set local role authenticated;
do $$
declare
  r jsonb := public.dashboard_period('2026-05-01', '2026-06-01');
  ids int[] := array(select (e->>'billid')::int from jsonb_array_elements(r->'bills') e);
  cost_of jsonb := (select jsonb_object_agg(e->>'product_code' || ':' || (e->>'billid'), e->'cost_price')
                      from jsonb_array_elements(r->'items') e);
begin
  perform pg_temp.ok('live sales only, bounds [start, end)', ids = array[-803, -802, -801]);
  perform pg_temp.ok('net_amount falls back to payment_amount',
    (select (e->>'net_amount')::numeric from jsonb_array_elements(r->'bills') e where (e->>'billid')::int = -802) = 400);
  perform pg_temp.ok('applied_codes carried',
    (select e->'applied_codes' from jsonb_array_elements(r->'bills') e where (e->>'billid')::int = -801) = '["GIFT"]');
  perform pg_temp.ok('items only from live bills', jsonb_array_length(r->'items') = 3);
  perform pg_temp.ok('variant cost from variant_costs', (cost_of->>'BC2698:-801')::numeric = 700);
  perform pg_temp.ok('manual cost from manual_items', (cost_of->>'BCX-T1:-802')::numeric = 300);
  perform pg_temp.ok('no variant: cost 0', (cost_of->>'BC2698:-803')::numeric = 0);
  perform pg_temp.ok('item fields carried',
    (select (e->>'quantity')::numeric = 2 and (e->>'discount_total')::numeric = 100 and e->>'category' = 'Saree'
            and (e->>'total')::numeric = 1000 and e->>'variantid' = '00000000-0000-4000-8000-0000000000e1'
       from jsonb_array_elements(r->'items') e where (e->>'billid')::int = -801));
  perform pg_temp.ok('empty period gives empty lists',
    public.dashboard_period('2020-01-01', '2020-02-01') = '{"bills": [], "items": []}'::jsonb);
end $$;
reset role;

-- A signed-in non-admin (a customer) gets no bills and never a cost.
select pg_temp.as_user('00000000-0000-4000-8000-0000000000d2');
set local role authenticated;
do $$
declare r jsonb := public.dashboard_period('2026-05-01', '2026-06-01');
begin
  perform pg_temp.ok('non-admin: empty lists', r = '{"bills": [], "items": []}'::jsonb);
end $$;
reset role;

-- Even if row security on bills let a non-admin read them, costs stay hidden by the views/RLS.
alter table public.bills disable row level security;
alter table public.bill_items disable row level security;
set local role authenticated;
do $$
declare r jsonb := public.dashboard_period('2026-05-01', '2026-06-01');
begin
  perform pg_temp.ok('non-admin with readable bills: every cost 0',
    jsonb_array_length(r->'items') = 3
    and not exists (select 1 from jsonb_array_elements(r->'items') e where (e->>'cost_price')::numeric <> 0));
end $$;
reset role;

-- Anon cannot call it.
set local role anon;
do $$
begin
  perform public.dashboard_period('2026-05-01', '2026-06-01');
  perform pg_temp.ok('anon refused', false);
exception when insufficient_privilege then
  perform pg_temp.ok('anon refused', true);
end $$;
reset role;

do $$
begin
  perform pg_temp.ok('security invoker, stable',
    (select not prosecdef and provolatile = 's' from pg_proc where proname = 'dashboard_period'));
end $$;

select count(*) filter (where passed) as pass, count(*) filter (where not passed) as fail from _dp_checks;
rollback;
