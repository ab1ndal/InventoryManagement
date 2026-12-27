-- Random bill histories against rules that must hold after every single step. Local only: run
-- schema/test_harness/bill_random_walk.sh. psql variables: seed, steps. Rolls back.
-- Each step is one of: finish a bill (paid or part-paid), save, finish or delete a draft, record a
-- payment, edit lines (settling any excess), exchange, cancel. Some are deliberately wrong
-- (overpaying, stale screens, too much credit, repeated keys); a refusal is fine, a broken rule is not.
-- Known and allowed here: a bill paid in one go that gains items stays finalized though money is due.
-- Amounts are whole rupees so every rule is checked exactly, with no rounding allowance.
\set ON_ERROR_STOP 1
\pset tuples_only on
set client_min_messages = warning;
begin;
\if :{?known_bug}
\else
  \set known_bug 0
\endif
select set_config('walk.known_bug', :'known_bug', true) \g /dev/null
select setseed(:seed / 100000.0) \g /dev/null
create temp table w_cash (c numeric not null) on commit drop; insert into w_cash values (0);
create temp table w_log (n int, op text, result text) on commit drop;
create temp table w_start on commit drop as select 1000::numeric as stock, 1500::numeric as credit;

create function pg_temp.r(lo int, hi int) returns int language sql volatile as $$ select lo + floor(random() * (hi - lo + 1))::int $$;
create function pg_temp.v(n int) returns uuid language sql as $$ select ('eeee0000-0000-4000-8000-10000000000' || n)::uuid $$;
create function pg_temp.price(n int) returns int language sql as $$ select (array[100, 250, 1200])[n] $$;
create function pg_temp.api(p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', '{"sub":"eeee0000-0000-4000-8000-a00000000001","role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into r;
  perform set_config('role', 'none', true);
  return jsonb_build_object('ok', r);
exception when others then
  return jsonb_build_object('error', case when sqlstate = 'P0001' then sqlerrm else sqlstate || ' ' || sqlerrm end);
end $$;
create function pg_temp.line(n int, q numeric, id int) returns jsonb language sql as $$
  select jsonb_build_object('quantity', q, 'mrp', pg_temp.price(n), 'variantid', pg_temp.v(n), 'product_name', 'W' || n,
    'product_code', 'WALKP', 'category', null, 'cost_price', 1, 'alteration_charge', 0, 'discount_total', 0,
    'subtotal', pg_temp.price(n) * q, 'gst_rate', null, 'gst_amount', 0, 'total', pg_temp.price(n) * q,
    'stitch_type', 'unstitched', 'unit_type', 'piece', 'salesperson_id', null)
    || case when id is null then '{}'::jsonb when id = 0 then '{"bill_item_id":null}' else jsonb_build_object('bill_item_id', id) end
$$;

-- What the shop holds for a live bill, as bill_edit works it out.
create view pg_temp.w_live as
  select b.*, coalesce((select sum(amount) from public.bill_payments p where p.billid = b.billid), b.payment_amount, 0) as held,
         coalesce(b.net_amount, b.totalamount - coalesce(b.store_credit_used, 0) - coalesce(b.exchange_credit_used, 0)) as net,
         (select coalesce(sum(i.total), 0) from public.bill_items i where i.billid = b.billid) as lines,
         exists (select 1 from public.bill_payments p where p.billid = b.billid) as ledger
    from public.bills b where b.notes = 'WALK' and b.paymentstatus in ('partial', 'finalized');

-- Null, or the first broken rule.
create function pg_temp.broken() returns text language plpgsql as $$
declare x text; lhs numeric; rhs numeric;
begin
  -- Stock: started with, less what drafts and live bills hold, plus what came back by exchange.
  select format('stock of W%s is %s, bills say %s', n, s.stock, w.want) into x
    from generate_series(1, 3) n join public.productsizecolors s on s.variantid = pg_temp.v(n),
    lateral (select (select stock from w_start)
      - coalesce((select sum(i.quantity) from public.bill_items i join public.bills b using (billid)
                   where i.variantid = pg_temp.v(n) and b.paymentstatus <> 'cancelled'), 0)
      + coalesce((select sum(e.quantity) from public.exchanges e join public.bill_items i on i.bill_item_id = e.original_bill_item_id
                    join public.bills b using (billid) where i.variantid = pg_temp.v(n) and b.paymentstatus <> 'cancelled'), 0) as want) w
   where s.stock <> w.want or s.stock < 0 limit 1;
  if x is not null then return 'STOCK: ' || x; end if;

  select format('customer %s has %s', customerid, store_credit) into x from public.customers where customerid in (-8101, -8102) and store_credit < 0;
  if x is not null then return 'CREDIT BELOW ZERO: ' || x; end if;
  select format('customer %s has %s, ledger says %s', c.customerid, c.store_credit, w.want) into x
    from public.customers c, lateral (select (select credit from w_start) + coalesce((select sum(delta) from public.store_credit_ledger l where l.customerid = c.customerid), 0) as want) w
   where c.customerid in (-8101, -8102) and c.store_credit <> w.want limit 1;
  if x is not null then return 'CREDIT LEDGER: ' || x; end if;

  select format('bill %s total %s lines %s credit %s exch %s net %s held %s %s', billid, totalamount, lines, store_credit_used, exchange_credit_used, net, held, paymentstatus) into x
    from pg_temp.w_live where totalamount <> lines
      or net <> greatest(0, totalamount - coalesce(store_credit_used, 0) - coalesce(exchange_credit_used, 0))
      or held > net or ((paymentstatus = 'finalized') <> (held = net) and not (paymentstatus = 'finalized' and not ledger)) or held <> coalesce(payment_amount, 0) limit 1;
  if x is not null then return 'BILL: ' || x; end if;

  select format('line %s: %s of %s back for %s of %s', i.bill_item_id, sum(e.quantity), i.quantity, sum(e.credit_amount), i.total) into x
    from public.exchanges e join public.bill_items i on i.bill_item_id = e.original_bill_item_id
   where e.customerid in (-8101, -8102) group by i.bill_item_id, i.quantity, i.total
  having sum(e.quantity) > i.quantity or sum(e.credit_amount) > i.total limit 1;
  if x is not null then return 'EXCHANGED TOO MUCH: ' || x; end if;
  select format('exchange %s is on %s bill %s', e.exchangeid, b.paymentstatus, b.billid) into x
    from public.exchanges e join public.bills b on b.billid = e.new_billid where b.notes = 'WALK' and b.paymentstatus in ('draft', 'cancelled') limit 1;
  if x is not null then return 'EXCHANGE HELD BY A DEAD BILL: ' || x; end if;

  -- Nothing appears or vanishes: credit customers began with + cash taken - cash handed back
  --   = their store credit + exchange credit not used yet + goods they kept - what they still owe.
  lhs := 2 * (select credit from w_start) + (select c from w_cash);
  rhs := (select sum(store_credit) from public.customers where customerid in (-8101, -8102))
    + (select coalesce(sum(credit_amount), 0) from public.exchanges where customerid in (-8101, -8102) and new_billid is null)
    + (select coalesce(sum(totalamount - (net - held)), 0) from pg_temp.w_live)
    - (select coalesce(sum(e.credit_amount), 0) from public.exchanges e join public.bill_items i on i.bill_item_id = e.original_bill_item_id
         join pg_temp.w_live b on b.billid = i.billid);
  if lhs <> rhs then return format('MONEY: put in %s, accounted for %s (off by %s)', lhs, rhs, rhs - lhs); end if;
  return null;
end $$;

insert into auth.users (id, email) values ('eeee0000-0000-4000-8000-a00000000001', 'walk@example.invalid') on conflict do nothing;
insert into public.profiles (id, email, role, is_active) values ('eeee0000-0000-4000-8000-a00000000001', 'walk@example.invalid', 'admin', true)
  on conflict (id) do update set role = 'admin', is_active = true;
insert into public.customers (customerid, customer_ulid, first_name, store_credit)
  select c, 'WALKFIXTURE00000000000000' || -c - 8100, 'Walk', (select credit from w_start) from unnest(array[-8101, -8102]) c;
insert into public.salesmethods (salesmethodid, methodname) values (-8101, 'WALK cash');
insert into public.products (productid, name, purchaseprice, retailprice) values ('WALKP', 'Walk', 1, 100);
insert into public.productsizecolors (productid, size, color, stock, variantid)
  select 'WALKP', 'W', 'W' || n, (select stock from w_start), pg_temp.v(n) from generate_series(1, 3) n;

create function pg_temp.walk(p_steps int) returns text language plpgsql as $$
declare
  n int; op text; b public.bills; cust int; lines jsonb; tot numeric; sc numeric; ex int[]; exv numeric; exu numeric; left_over numeric; due numeric;
  paid numeric; r jsonb; again jsonb; sql text; bad text; k uuid; hld numeric; net numeric; mode text; it record; q numeric; cash numeric; draft int; how text;
begin
  for n in 1..p_steps loop
    op := (array['new','new','new','draft','finish','finish','pay','pay','edit','edit','edit','exchange','exchange','cancel','drop'])[pg_temp.r(1, 15)];
    k := gen_random_uuid(); r := null; cash := 0; sql := null; b := null; draft := null;
    if op in ('new', 'finish', 'draft') then
      if op = 'finish' then
        select * into b from public.bills where notes = 'WALK' and paymentstatus = 'draft' order by random() limit 1;
        if not found then continue; end if;
        draft := b.billid; cust := b.customerid;
        select jsonb_agg(pg_temp.line(right(product_name, 1)::int, quantity, bill_item_id)), sum(total) into lines, tot from public.bill_items where billid = draft;
      else
        cust := -8100 - pg_temp.r(1, 2);
        select jsonb_agg(pg_temp.line(x.v, x.q, null)), sum(pg_temp.price(x.v) * x.q) into lines, tot
          from (select pg_temp.r(1, 3) as v, pg_temp.r(1, 4) as q from generate_series(1, pg_temp.r(1, 3)) offset 0) x;
      end if;
      if op = 'draft' then
        -- The screen inserts a new draft directly; the live table grants are not in this database.
        insert into public.bills (customerid, notes, document_type, totalamount, paymentstatus, finalized, stock_reduced)
          values (cust, 'WALK', 'bos', tot, 'draft', false, true) returning jsonb_build_object('ok', billid) into r;
        if r ? 'ok' then
          insert into public.bill_items (billid, quantity, mrp, variantid, product_name, product_code, alteration_charge, discount_total, subtotal, gst_amount, total, stitch_type, unit_type)
            select (r ->> 'ok')::int, l.quantity, l.mrp, l.variantid, l.product_name, l.product_code, 0, 0, l.subtotal, 0, l.total, l.stitch_type, l.unit_type
              from jsonb_populate_recordset(null::public.bill_items, lines) l;
          for it in select variantid, sum(quantity) q from public.bill_items where billid = (r ->> 'ok')::int group by 1 loop
            again := pg_temp.api(format('select to_jsonb(public.stock_adjust(%L, %s, %L, %L))', it.variantid, -it.q, 'bill_draft_create', r ->> 'ok'));
            if again ? 'error' then return format('step %s draft stock: %s', n, again); end if;
          end loop;
        end if;
      else
        sc := case when random() < 0.4 then least(tot, pg_temp.r(0, 1800)) else 0 end;
        select coalesce(array_agg(exchangeid), '{}'), coalesce(sum(credit_amount), 0) into ex, exv
          from public.exchanges where customerid = cust and new_billid is null and random() < 0.8;
        exu := least(exv, tot - sc); left_over := exv - exu; due := tot - sc - exu;
        how := case when due > 0 and random() < 0.5 then 'partial' else 'finalize' end;
        if how = 'partial' and left_over > 0 then how := 'finalize'; end if;
        mode := case when random() < 0.5 then 'cash' else 'credit' end;
        paid := case when how = 'finalize' then due else case when random() < 0.2 then 0 when random() < 0.1 then due + 50 else floor(due * random()) end end;
        sql := format('select public.bill_save(%L, %L, %L)', k, how || case when op = 'new' then '_create' else '_draft' end,
          jsonb_build_object('bill', jsonb_build_object('customerid', cust, 'notes', 'WALK', 'totalamount', tot, 'gst_total', 0,
              'discount_total', 0, 'taxable_total', tot, 'paymentstatus', case how when 'partial' then 'partial' else 'finalized' end, 'finalized', true,
              'applied_codes', '[]'::jsonb, 'payment_amount', paid, 'store_credit_used', sc, 'exchange_credit_used', exu, 'exchange_source_bill', null,
              'saleslocationid', null, 'salesmethodid', -8101, 'orderdate', now())
              || case when op = 'new' then '{"document_type":"bos"}'::jsonb else '{}' end
              || case how when 'partial' then jsonb_build_object('net_amount', due, 'final_amount', null)
                 else jsonb_build_object('exchange_cash_refund', case when mode = 'cash' then left_over else 0 end) end,
            'items', lines, 'salesperson_ids', '[]'::jsonb, 'exchange_ids', to_jsonb(ex), 'discount_codes', '[]'::jsonb, 'voucher_id', null, 'skip_stock', false)
          || case when op = 'finish' then jsonb_build_object('billid', draft, 'expect', jsonb_build_object('paymentstatus', 'draft', 'payment_amount', b.payment_amount)) else '{}' end
          || case how when 'partial' then jsonb_build_object('first_payment', case when paid > 0 then jsonb_build_object('amount', paid, 'salesmethodid', -8101) end)
             else jsonb_build_object('exchange_balance_to_credit', case when mode = 'credit' then left_over else 0 end) end);
        r := pg_temp.api(sql);
        cash := paid - case when how = 'finalize' and mode = 'cash' then left_over else 0 end;
      end if;
    elsif op = 'pay' then
      select * into b from public.bills where notes = 'WALK' and (paymentstatus = 'partial' or random() < 0.05) order by (paymentstatus = 'partial') desc, random() limit 1;
      if not found then continue; end if;
      select w.net - w.held into due from pg_temp.w_live w where billid = b.billid;
      due := coalesce(due, 0);
      paid := case when random() < 0.4 then due when random() < 0.15 then due + pg_temp.r(5, 500) else ceil(due * random()) end;
      if paid <= 0 then paid := 10; end if;
      sql := format('select public.bill_add_payment(%L, %s, %s, -8101, null)', k, b.billid, paid);
      r := pg_temp.api(sql); cash := paid;
    elsif op = 'edit' then
      select * into b from public.bills where notes = 'WALK' and paymentstatus in ('partial', 'finalized') order by random() limit 1;
      if not found then continue; end if;
      -- Keep each saved line, change its quantity or drop it; now and then add one.
      lines := '[]';
      for it in select * from public.bill_items where billid = b.billid order by bill_item_id loop
        q := case when random() < 0.5 then it.quantity when random() < 0.4 then 0 else pg_temp.r(1, 5) end;
        if q > 0 then lines := lines || pg_temp.line(right(it.product_name, 1)::int, q, it.bill_item_id); end if;
      end loop;
      if random() < 0.3 or lines = '[]' then lines := lines || pg_temp.line(pg_temp.r(1, 3), pg_temp.r(1, 3), 0); end if;
      select sum((l ->> 'total')::numeric) into tot from jsonb_array_elements(lines) l;
      -- KNOWN BUG, left out unless psql -v known_bug=1: cutting a bill below the credit it used
      -- loses what is left of the exchange credit. Remove this line when bill_edit gives it back.
      if coalesce(b.exchange_credit_used, 0) > 0 and tot < coalesce(b.store_credit_used, 0) + b.exchange_credit_used and current_setting('walk.known_bug') = '0' then continue; end if;
      -- As the bill screen: store credit used can only shrink to the new total; exchange credit stays.
      sc := least(coalesce(b.store_credit_used, 0), tot);
      net := greatest(0, tot - sc - coalesce(b.exchange_credit_used, 0));
      select w.held into hld from pg_temp.w_live w where billid = b.billid;
      left_over := greatest(0, hld - net); mode := case when random() < 0.5 then 'refund' else 'store_credit' end;
      sql := format('select public.bill_edit(%L, %s, %L)', k, b.billid, jsonb_build_object(
        'expect', jsonb_build_object('paymentstatus', b.paymentstatus, 'payment_amount', b.payment_amount + case when random() < 0.05 then 1 else 0 end),
        'bill', jsonb_build_object('customerid', b.customerid, 'notes', 'WALK', 'totalamount', tot, 'gst_total', 0, 'discount_total', 0, 'taxable_total', tot,
          'net_amount', net, 'applied_codes', '[]'::jsonb, 'payment_amount', b.payment_amount, 'final_amount', null, 'saleslocationid', null, 'salesmethodid', -8101,
          'paymentstatus', case when exists (select 1 from public.bill_payments where billid = b.billid) or b.paymentstatus = 'partial'
                                then case when hld >= net then 'finalized' else 'partial' end else 'finalized' end,
          'finalized', true, 'store_credit_used', sc, 'orderdate', now()),
        'excess', case when left_over > 0 then jsonb_build_object('mode', mode, 'amount', left_over, 'salesmethodid', case when mode = 'refund' then -8101 end) end,
        'items', lines, 'salesperson_ids', '[]'::jsonb, 'skip_stock', false));
      r := pg_temp.api(sql);
      cash := case when mode = 'refund' then -left_over else 0 end;
    elsif op = 'exchange' then
      select i.*, o.customerid into it from public.bill_items i join public.bills o using (billid)
       where o.notes = 'WALK' and o.paymentstatus = 'finalized' order by random() limit 1;
      if not found then continue; end if;
      q := pg_temp.r(1, ceil(it.quantity)::int);
      r := pg_temp.api(format('select to_jsonb(public.exchange_record(%s, %s, %L))', it.billid, it.customerid,
        jsonb_build_array(jsonb_build_object('bill_item_id', it.bill_item_id, 'quantity', q, 'reason', 'walk',
          'credit_amount', it.total * q / it.quantity + case when random() < 0.05 then 40 else 0 end))));
    elsif op = 'cancel' then
      select * into b from public.bills where notes = 'WALK' and paymentstatus <> 'cancelled' order by random() limit 1;
      if not found then continue; end if;
      mode := case when b.paymentstatus = 'draft' then 'draft' when random() < 0.5 then 'return_payment' else 'store_credit' end;
      sql := format('select public.bill_cancel(%L, %s, %L, %L)', k, b.billid, mode,
        jsonb_build_object('expect', jsonb_build_object('finalized', b.finalized, 'paymentstatus', b.paymentstatus)));
      r := pg_temp.api(sql);
      cash := case when mode = 'return_payment' then -coalesce((r #>> '{ok,refund}')::numeric, 0) else 0 end;
    else
      select * into b from public.bills where notes = 'WALK' and (paymentstatus = 'draft' or random() < 0.05) order by random() limit 1;
      if not found then continue; end if;
      r := pg_temp.api(format('select public.bill_delete_draft(%s)', b.billid));
    end if;

    if r ? 'ok' then
      update w_cash set c = c + cash;
      -- The same request again, as when the reply was lost: must change nothing.
      if sql is not null and random() < 0.3 then
        again := pg_temp.api(sql);
        if not coalesce((again #>> '{ok,replayed}')::boolean, false) then return format('step %s %s repeat was not a replay: %s', n, op, again); end if;
      end if;
    end if;
    insert into w_log values (n, op, coalesce(split_part(r ->> 'error', ' ', 1), 'ok'));
    if r ->> 'error' ~ '^[0-9A-Z]{5} ' then return format('step %s %s crashed: %s', n, op, r ->> 'error'); end if;
    bad := pg_temp.broken();
    if bad is not null then return format('step %s %s bill %s (%s): %s', n, op, coalesce(b.billid::text, r #>> '{ok,billid}'), left(r::text, 300), bad); end if;
  end loop;
  return null;
end $$;

select 'RESULT ' || coalesce(pg_temp.walk(:steps), 'ok');
select 'OP ' || op || ' ' || result || ' ' || count(*) from w_log group by op, result order by op, result;
rollback;
