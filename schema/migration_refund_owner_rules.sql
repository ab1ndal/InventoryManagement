-- Owner refund rules (2026-12-12).
--   1. Customer return: the customer's choice (store credit / original payment) is recorded when
--      the return is opened; receiving it creates the refund already carrying that choice. Returns
--      opened before this migration (no stored choice) keep the 48 h choice email.
--   2. Staff cancel, unavailable / short stock and RTO refunds go to the original payment at once:
--      no choice email, no timer. Gateway legs land in 'processing' and refund-sweeper submits
--      them (refund_id = leg id, so a repeat never pays twice). Credit legs still return as credit.
--   3. RTO is split: "Received" only records the parcel (status rto_received); the check step
--      (online_order_rto_check) restocks what staff accept and creates the refund.
--   5. Every refund that sends money back to the original payment enqueues
--      refund_notify:<id>:initiated ("refund started" email).
-- stock_race refunds keep the choice email (unchanged).
-- Depends on: migration_online_orders.sql, migration_online_orders_refunds.sql,
-- migration_online_orders_rebook.sql, migration_online_returns.sql.

alter table public.order_returns add column if not exists refund_choice text
  check (refund_choice is null or refund_choice in ('store_credit', 'original'));
alter table public.orders add column if not exists rto_checked_at timestamptz;
alter table public.orders add column if not exists rto_check jsonb;

-- Applies a refund choice: store credit completes the gateway legs as credit; original marks them
-- processing for refund-sweeper / refund-choice to submit. Caller holds the refund row lock and
-- has checked no choice was made. Returns the gateway legs to submit ([{leg_id, amount}]).
create or replace function public._online_refund_settle(p_refund uuid, p_choice text, p_by text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.order_refunds;
  l public.order_refund_legs;
  v_legs jsonb := '[]'::jsonb;
begin
  if p_choice is null or p_choice not in ('store_credit', 'original') then raise exception 'bad choice'; end if;
  select * into r from public.order_refunds where id = p_refund;
  update public.order_refunds set choice = p_choice, chosen_at = now(), updated_at = now() where id = r.id;
  for l in select * from public.order_refund_legs where refund_id = r.id and source in ('gateway', 'shipping_gateway')
             and status = 'pending' loop
    if p_choice = 'store_credit' then
      perform public._online_leg_complete_credit(l.id);
    else
      update public.order_refund_legs set status = 'processing', destination = 'original', updated_at = now()
       where id = l.id;
      v_legs := v_legs || jsonb_build_object('leg_id', l.id, 'amount', l.amount);
    end if;
  end loop;
  perform public._online_refund_recompute(r.id);
  if jsonb_array_length(v_legs) > 0 then
    perform public._enqueue_job(r.order_id, 'refund_notify', r.id::text || ':initiated');
  end if;
  perform public._online_event(r.order_id, 'refund_choice', null, null, null,
    jsonb_build_object('refund_id', r.id, 'choice', p_choice, 'by', p_by));
  return v_legs;
end;
$$;

-- p_choice null: gateway legs wait for the shopper's choice (48 h link). Otherwise the refund is
-- settled with that choice at once.
create or replace function public._online_refund_create(
  p_order_id uuid, p_reason text, p_units jsonb, p_include_shipping boolean, p_actor uuid, p_choice text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  it public.order_items;
  u record;
  v_id uuid := gen_random_uuid();
  v_k int;
  v_c numeric(12,2);
  v_g numeric(12,2);
  v_credit numeric(12,2) := 0;
  v_gateway numeric(12,2) := 0;
  v_ship_c numeric(12,2) := 0;
  v_ship_g numeric(12,2) := 0;
  v_units int := 0;
  v_leg record;
  v_has_gateway boolean;
begin
  if p_choice is not null and p_choice not in ('store_credit', 'original') then raise exception 'bad choice'; end if;
  select * into o from public.orders where id = p_order_id;

  if p_include_shipping and o.shipping > 0 and not exists (
       select 1 from public.order_refund_legs l join public.order_refunds r on r.id = l.refund_id
        where r.order_id = o.id and l.source in ('shipping_credit', 'shipping_gateway')) then
    v_ship_c := o.shipping_credit_part;
    v_ship_g := o.shipping_gateway_part;
  end if;

  if not exists (select 1 from jsonb_to_recordset(coalesce(p_units, '[]'::jsonb)) as x(item_id uuid, units int)
                  where x.units > 0)
     and v_ship_c + v_ship_g = 0 then
    return null;
  end if;

  insert into public.order_refunds (id, order_id, reason, created_by)
  values (v_id, o.id, p_reason, p_actor);

  for u in select x.item_id, x.units from jsonb_to_recordset(coalesce(p_units, '[]'::jsonb)) as x(item_id uuid, units int)
            where x.units > 0 loop
    select * into it from public.order_items where id = u.item_id and order_id = o.id for update;
    if not found then
      raise exception 'refund: item % not in order %', u.item_id, o.order_ref;
    end if;
    v_k := u.units;
    if it.refunded_qty + v_k > it.qty then
      raise exception 'refund: item % would refund % of % units', it.id, it.refunded_qty + v_k, it.qty;
    end if;
    v_c := public._cum_alloc(it.credit_part, it.qty, it.refunded_qty + v_k) - public._cum_alloc(it.credit_part, it.qty, it.refunded_qty);
    v_g := public._cum_alloc(it.gateway_part, it.qty, it.refunded_qty + v_k) - public._cum_alloc(it.gateway_part, it.qty, it.refunded_qty);
    insert into public.order_refund_items (refund_id, item_id, units, credit_amount, gateway_amount)
    values (v_id, it.id, v_k, v_c, v_g);
    update public.order_items set refunded_qty = refunded_qty + v_k, refund_id = v_id where id = it.id
      returning * into it;
    update public.order_items set status = public._item_status(it) where id = it.id;
    v_credit := v_credit + v_c;
    v_gateway := v_gateway + v_g;
    v_units := v_units + v_k;
  end loop;

  if v_credit > 0 then
    insert into public.order_refund_legs (refund_id, source, amount) values (v_id, 'credit', v_credit);
  end if;
  if v_gateway > 0 then
    insert into public.order_refund_legs (refund_id, source, amount) values (v_id, 'gateway', v_gateway);
  end if;
  if v_ship_c > 0 then
    insert into public.order_refund_legs (refund_id, source, amount) values (v_id, 'shipping_credit', v_ship_c);
  end if;
  if v_ship_g > 0 then
    insert into public.order_refund_legs (refund_id, source, amount) values (v_id, 'shipping_gateway', v_ship_g);
  end if;

  v_has_gateway := v_gateway + v_ship_g > 0;
  update public.order_refunds
     set credit_amount = v_credit, gateway_amount = v_gateway, shipping_amount = v_ship_c + v_ship_g,
         total_amount = v_credit + v_gateway + v_ship_c + v_ship_g, units = v_units,
         token = case when v_has_gateway and p_choice is null then replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') end,
         token_expires_at = case when v_has_gateway and p_choice is null then now() + interval '48 hours' end
   where id = v_id;

  for v_leg in select id from public.order_refund_legs where refund_id = v_id and source in ('credit', 'shipping_credit') loop
    perform public._online_leg_complete_credit(v_leg.id);
  end loop;
  perform public._online_refund_recompute(v_id);
  if v_has_gateway and p_choice is not null then
    perform public._online_refund_settle(v_id, p_choice, 'at_creation');
  end if;

  perform public._enqueue_job(o.id, 'refund_notify', v_id::text);
  perform public._online_event(o.id, 'refund_created', null, null, p_actor,
    jsonb_build_object('refund_id', v_id, 'reason', p_reason, 'units', v_units,
      'credit', v_credit, 'gateway', v_gateway, 'shipping', v_ship_c + v_ship_g, 'choice', p_choice));
  return v_id;
end;
$$;

-- Every existing caller uses this form: shop-side refunds (cancel, unavailable, rto) go to the
-- original payment at once; stock_race (and anything else) keeps the shopper's choice link.
create or replace function public._online_refund_create(
  p_order_id uuid, p_reason text, p_units jsonb, p_include_shipping boolean, p_actor uuid)
returns uuid
language sql
security definer
set search_path = public
as $$
  select public._online_refund_create(p_order_id, p_reason, p_units, p_include_shipping, p_actor,
    case when p_reason in ('cancel', 'unavailable', 'rto') then 'original' end)
$$;

create or replace function public.online_refund_choose(p_token text, p_choice text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.order_refunds;
  o public.orders;
  v_vouchers jsonb := '[]'::jsonb;
  v_credit numeric(12,2) := 0;
  v_legs jsonb;
  v_status text;
begin
  if p_choice is null or p_choice not in ('store_credit', 'original') then raise exception 'bad choice'; end if;
  select * into r from public.order_refunds where token = p_token and p_token is not null for update;
  if not found then raise exception 'refund link not valid'; end if;
  if r.choice is not null or r.status <> 'awaiting_choice' then
    raise exception 'refund choice already made';
  end if;
  if r.token_expires_at < now() then raise exception 'refund link expired'; end if;
  select * into o from public.orders where id = r.order_id;

  v_legs := public._online_refund_settle(r.id, p_choice, 'shopper');
  select status into v_status from public.order_refunds where id = r.id;

  select coalesce(jsonb_agg(jsonb_build_object('code', v.voucher_id, 'value', v.value, 'expiry', v.expiry_date)), '[]'::jsonb)
    into v_vouchers
    from public.order_refund_legs x join public.vouchers v on v.voucher_id = x.voucher_id
   where x.refund_id = r.id;
  select coalesce(sum(x.amount), 0) into v_credit from public.order_refund_legs x
   where x.refund_id = r.id and x.destination = 'store_credit' and x.status = 'completed';

  return jsonb_build_object('refund_id', r.id, 'order_ref', o.order_ref, 'choice', p_choice, 'status', v_status,
    'vouchers', v_vouchers, 'credit_added', v_credit, 'gateway_legs', v_legs);
end;
$$;

create or replace function public.online_refund_default_expired()
returns setof uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.order_refunds;
begin
  for r in select * from public.order_refunds
            where status = 'awaiting_choice' and choice is null and token_expires_at < now()
            order by created_at for update skip locked loop
    perform public._online_refund_settle(r.id, 'original', 'default_48h');
    return next r.id;
  end loop;
end;
$$;

-- Return opened with the customer's refund choice. The 9-argument form (no choice) stays for old
-- callers; its returns fall back to the choice email when received.
create or replace function public.online_return_open(
  p_order_id uuid, p_actor uuid, p_is_superadmin boolean, p_reason text, p_contacted_at timestamptz,
  p_items jsonb, p_note text, p_return_awb text, p_override_reason text, p_refund_choice text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_refund_choice is null or p_refund_choice not in ('store_credit', 'original') then
    raise exception 'refund choice must be store_credit or original';
  end if;
  v_id := public.online_return_open(p_order_id, p_actor, p_is_superadmin, p_reason, p_contacted_at,
                                    p_items, p_note, p_return_awb, p_override_reason);
  update public.order_returns set refund_choice = p_refund_choice where id = v_id;
  return v_id;
end;
$$;

create or replace function public.online_return_receive(p_return_id uuid, p_actor uuid, p_items jsonb, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ret public.order_returns;
  o public.orders;
  v_plan jsonb;
  v_ship boolean;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_expected jsonb;
  v_refund uuid;
  v_actual jsonb;
  e jsonb;
  v_restocked int := 0;
begin
  select * into ret from public.order_returns where id = p_return_id;
  if not found then
    raise exception 'return % not found', p_return_id;
  end if;
  -- Lock order shared with open/cancel and the in-store exchange RPC: order, bill items by id, return.
  select * into o from public.orders where id = ret.order_id for update;
  perform 1 from public.bill_items where billid = o.bill_id order by bill_item_id for update;
  select * into ret from public.order_returns where id = p_return_id for update;

  if ret.status in ('refunded', 'rejected') then
    return jsonb_build_object('status', ret.status, 'refund_id', ret.refund_id,
                              'refund', public._online_return_refund_json(ret.refund_id));
  end if;
  if ret.status <> 'open' then
    raise exception 'return % is % and cannot be received', p_return_id, ret.status;
  end if;

  v_plan := public._online_return_plan(ret.id, p_items);
  v_ship := (v_plan ->> 'include_shipping')::boolean;
  if (v_plan ->> 'short')::boolean and v_note is null then
    raise exception 'a note is required when pieces fail the check';
  end if;
  if ret.reason = 'damaged_wrong'
     and not exists (select 1 from public.order_return_photos where return_id = ret.id) then
    raise exception 'add at least one photo before receiving a damaged/wrong return';
  end if;

  for e in select * from jsonb_array_elements(p_items) loop
    update public.order_return_items
       set received_units = (e ->> 'received_units')::int, restock_units = (e ->> 'restock_units')::int
     where return_id = ret.id and item_id = (e ->> 'item_id')::uuid;
  end loop;

  if (v_plan ->> 'received')::int = 0 then
    update public.order_returns
       set status = 'rejected', received_by = p_actor, received_at = now(), receive_note = v_note, updated_at = now()
     where id = ret.id;
    perform public._online_event(o.id, 'return_rejected', o.status, o.status, p_actor,
      jsonb_build_object('return_id', ret.id, 'note', v_note));
    return jsonb_build_object('status', 'rejected', 'refund_id', null, 'refund', null);
  end if;

  for e in select x.value from jsonb_array_elements(p_items) x where (x.value ->> 'restock_units')::int > 0 loop
    perform public._stock_apply(
      (select i.variantid from public.order_items i where i.id = (e ->> 'item_id')::uuid),
      (e ->> 'restock_units')::int);
    v_restocked := v_restocked + (e ->> 'restock_units')::int;
  end loop;

  v_expected := public._online_return_amounts(o.id, v_plan -> 'units', v_ship);
  v_refund := public._online_refund_create(o.id, 'return', v_plan -> 'units', v_ship, p_actor, ret.refund_choice);
  v_actual := public._online_return_refund_json(v_refund);
  if v_actual is distinct from v_expected then
    raise exception 'return refund % differs from preview % (return %)', v_actual, v_expected, ret.id;
  end if;
  perform public._online_bill_offset(v_refund,
    case ret.reason when 'damaged_wrong' then 'Return: damaged/wrong' else 'Return: change of mind' end, v_ship);

  update public.order_returns
     set status = 'refunded', refund_id = v_refund, received_by = p_actor, received_at = now(),
         receive_note = v_note, updated_at = now()
   where id = ret.id;
  perform public._online_event(o.id, 'return_refunded', o.status, o.status, p_actor,
    jsonb_build_object('return_id', ret.id, 'refund_id', v_refund, 'received', (v_plan ->> 'received')::int,
      'restocked', v_restocked, 'include_shipping', v_ship, 'amounts', v_actual,
      'refund_choice', ret.refund_choice));
  return jsonb_build_object('status', 'refunded', 'refund_id', v_refund, 'refund', v_actual);
end;
$$;

-- RTO step 1: the courier brought the parcel back. Nothing is restocked or refunded until the
-- check (online_order_rto_check). Repeat call returns the RTO refund, if the check made one.
create or replace function public.online_order_rto_received(p_order_id uuid, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  if o.status = 'rto_received' then
    return (select r.id from public.order_refunds r where r.order_id = o.id and r.reason = 'rto');
  end if;
  if o.status <> 'rto' then raise exception 'parcel received back is only for RTO orders (now %)', o.status; end if;

  update public.orders set status = 'rto_received', updated_at = now() where id = o.id;
  perform public._online_event(o.id, 'rto_received', 'rto', 'rto_received', p_actor, '{}'::jsonb);
  return null;
end;
$$;

-- RTO step 2: staff checked the returned parcel. p_items: [{item_id, received_units, restock_units}]
-- for every item still out with the courier (shipped, not yet returned or refunded). Restocks the
-- restock units and refunds every such unit (the customer never got them) to the original payment.
-- A note is required when anything is missing or not restocked. Repeat call returns the refund.
create or replace function public.online_order_rto_check(p_order_id uuid, p_actor uuid, p_items jsonb, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  it public.order_items;
  e jsonb;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_units jsonb := '[]'::jsonb;
  v_n int;
  v_recv int;
  v_restock int;
  v_short boolean := false;
  v_refund uuid;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  if o.rto_checked_at is not null
     or exists (select 1 from public.order_refunds r where r.order_id = o.id and r.reason = 'rto') then
    return (select r.id from public.order_refunds r where r.order_id = o.id and r.reason = 'rto');
  end if;
  if o.status <> 'rto_received' then
    raise exception 'mark the parcel received before checking it (now %)', o.status;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'items must be a list'; end if;

  for it in select * from public.order_items where order_id = o.id order by variantid, line_no loop
    v_n := least(it.shipped_qty - it.rto_qty, it.qty - it.refunded_qty);
    if v_n <= 0 then
      continue;
    end if;
    select x.value into e from jsonb_array_elements(p_items) x where (x.value ->> 'item_id')::uuid = it.id;
    if e is null then raise exception 'check result missing for item %', it.id; end if;
    v_recv := (e ->> 'received_units')::int;
    v_restock := (e ->> 'restock_units')::int;
    if v_recv is null or v_restock is null or v_recv < 0 or v_restock < 0 or v_recv > v_n or v_restock > v_recv then
      raise exception 'item %: received % and restock % must satisfy 0 <= restock <= received <= %',
        it.id, v_recv, v_restock, v_n;
    end if;
    v_short := v_short or v_restock < v_n;
    if v_restock > 0 then
      perform public._stock_apply(it.variantid, v_restock);
    end if;
    update public.order_items set rto_qty = rto_qty + v_n where id = it.id;
    v_units := v_units || jsonb_build_object('item_id', it.id, 'units', v_n);
  end loop;
  if (select count(*) from jsonb_array_elements(p_items)) <> jsonb_array_length(v_units) then
    raise exception 'check lists items that are not out with the courier';
  end if;
  if v_short and v_note is null then
    raise exception 'a note is required when pieces are missing or not restocked';
  end if;

  v_refund := public._online_refund_create(o.id, 'rto', v_units, false, p_actor);
  if v_refund is not null then
    perform public._online_bill_offset(v_refund, 'RTO', false);
  end if;

  update public.orders
     set rto_checked_at = now(), rto_check = jsonb_build_object('items', p_items, 'note', v_note, 'by', p_actor),
         updated_at = now()
   where id = o.id;
  perform public._online_event(o.id, 'rto_checked', o.status, o.status, p_actor,
    jsonb_build_object('refund_id', v_refund, 'units', v_units, 'items', p_items, 'note', v_note));
  return v_refund;
end;
$$;

-- Orders already at rto_received were restocked and refunded by the old one-click step.
update public.orders o set rto_checked_at = coalesce(o.updated_at, now())
 where o.status = 'rto_received' and o.rto_checked_at is null;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public._online_refund_settle(uuid, text, text)',
    'public._online_refund_create(uuid, text, jsonb, boolean, uuid, text)',
    'public._online_refund_create(uuid, text, jsonb, boolean, uuid)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array[
    'public.online_return_open(uuid, uuid, boolean, text, timestamptz, jsonb, text, text, text, text)',
    'public.online_order_rto_received(uuid, uuid)',
    'public.online_order_rto_check(uuid, uuid, jsonb, text)',
    'public.online_return_receive(uuid, uuid, jsonb, text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
