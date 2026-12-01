-- Ship decision, part 1 (design docs/superpowers/specs/2026-12-01-ship-decision-design.md).
-- Process of a Shiprocket order splits in two: Confirm stock (shelf check done → 'processed', no
-- courier call, no op lease) and, later, Choose shipper (claims 'process' from 'processed').
-- This part adds Confirm stock, moves the 'process' claim from 'paid' to 'processed', lets cancel
-- claim a Shiprocket order at 'processed', and keeps the customer's Processed time on Confirm stock.
-- Deploy order: this migration with the edge functions that call online_order_confirm_stock (the
-- old edge Process claims from 'paid', which this migration refuses).
-- Run after migration_order_public_json_product_code.sql. Idempotent; no BEGIN/COMMIT.
--
-- ============================== CONTRACT ==============================
-- _online_build_plan(o public.orders, p_actor uuid) returns jsonb
--   The shelf-check outcome shared by online_order_prepare_process and online_order_confirm_stock
--   (moved out of prepare_process unchanged). Units stock_taken - available_qty are refunded
--   ('unavailable'); a rebooked order's bill gets the offset ('Rebook: unavailable', shipping only
--   when nothing ships). Returns {shippable_items: [{item_id, variant_id, product_id, name, size,
--   color, units, unit_price, paid_value (net of refunds)}], all_unavailable, refund_id}. Writes no
--   order status and no event: the caller holds the order row lock and does both.
-- online_order_prepare_process: behaviour unchanged (now calls _online_build_plan).
-- online_order_confirm_stock(p_order_id uuid, p_actor uuid) returns jsonb
--   {status, refund_id, all_unavailable, changed, sr_order_id}. Ship order, courier not chosen
--   (null), status 'paid', no op, availability set for every item that took stock. Plan from
--   _online_build_plan stored in process_plan. Nothing available → 'cancelled', event cancelled
--   paid → cancelled {reason, refund_id}. Otherwise 'processed', process_error null, event
--   'processed' paid → processed {refund_id}. sr_order_id (first call only) is the Shiprocket order
--   created at payment; the caller cancels it when the order was cancelled. A repeat (status
--   'processed', plan stored, courier null) returns the stored result with changed=false and
--   sr_order_id null. A repeat after the all-unavailable cancel (status 'cancelled', courier-less
--   plan with all_unavailable, and this function's cancel event from 'paid' for that refund)
--   returns {status 'cancelled', same refund_id, all_unavailable true, changed false, sr_order_id}
--   so the caller can retry the Shiprocket cancel.
-- online_order_claim: unchanged except the fresh process/cancel claim. 'process' claims only a
--   Shiprocket order (courier null) at 'processed'; it no longer claims from 'paid'. 'cancel'
--   claims from 'paid' or 'processed' for any courier, 'ready_for_pickup', and 'packed' only for
--   porter/self.
-- _order_tracking_json: status_times.processed is the EARLIEST event to 'processed' after the
--   latest rebook, so a booking attempt that fails back to 'processed' and a send back do not move
--   it. Every other status unchanged.
-- Execute granted to service_role only.
-- =====================================================================
set local lock_timeout = '3s';

-- ---------- shared shelf-check outcome ----------
create or replace function public._online_build_plan(o public.orders, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.order_items;
  v_units jsonb := '[]'::jsonb;
  v_ship jsonb := '[]'::jsonb;
  v_avail int := 0;
  v_refund uuid;
  v_all boolean;
  v_left int;
begin
  for it in select * from public.order_items where order_id = o.id order by line_no loop
    v_left := it.stock_taken - coalesce(it.available_qty, 0);
    if v_left > 0 then
      v_units := v_units || jsonb_build_object('item_id', it.id, 'units', v_left);
    end if;
    v_avail := v_avail + coalesce(it.available_qty, 0);
  end loop;
  v_all := v_avail = 0;

  v_refund := public._online_refund_create(o.id, 'unavailable', v_units, v_all, p_actor);
  -- Second shelf check of a rebooked order: the bill already lists these units.
  if v_refund is not null and o.bill_id is not null then
    perform public._online_bill_offset(v_refund, 'Rebook: unavailable', v_all);
  end if;

  for it in select * from public.order_items where order_id = o.id and coalesce(available_qty, 0) > 0 order by line_no loop
    v_ship := v_ship || jsonb_build_object('item_id', it.id, 'variant_id', it.variantid, 'product_id', it.productid,
      'name', it.product_name, 'size', it.size, 'color', it.color, 'units', it.available_qty,
      'unit_price', it.unit_price,
      'paid_value', it.paid_value - coalesce((select sum(ri.credit_amount + ri.gateway_amount)
                                                from public.order_refund_items ri where ri.item_id = it.id), 0));
  end loop;

  return jsonb_build_object('shippable_items', v_ship, 'all_unavailable', v_all, 'refund_id', v_refund);
end;
$$;

-- ---------- prepare process: same behaviour, shared plan ----------
create or replace function public.online_order_prepare_process(p_order_id uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_plan jsonb;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  if o.process_plan is not null then
    return o.process_plan;
  end if;
  if o.status <> 'processing' or o.op_action <> 'process' then
    raise exception 'prepare_process: order must be claimed for processing (now %)', o.status;
  end if;
  if exists (select 1 from public.order_items i where i.order_id = o.id and i.stock_taken > 0 and i.available_qty is null) then
    raise exception 'availability not set for every item';
  end if;

  v_plan := public._online_build_plan(o, p_actor);
  if (v_plan ->> 'all_unavailable')::boolean then
    update public.orders set status = 'cancelled', process_plan = v_plan, op_key = null, op_action = null,
           op_actor = null, op_lease_until = null, updated_at = now() where id = o.id;
    perform public._online_event(o.id, 'cancelled', 'processing', 'cancelled', p_actor,
      jsonb_build_object('reason', 'no item available', 'refund_id', v_plan -> 'refund_id'));
  else
    update public.orders set process_plan = v_plan, updated_at = now() where id = o.id;
    perform public._online_event(o.id, 'process_prepared', o.status, o.status, p_actor, v_plan);
  end if;
  return v_plan;
end;
$$;

-- ---------- confirm stock (Shiprocket order, courier not chosen yet) ----------
-- One transaction under the order row lock and no courier call, so no op lease (same shape as
-- online_order_manual_process).
create or replace function public.online_order_confirm_stock(p_order_id uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_plan jsonb;
  v_refund jsonb;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  -- Retry after a lost response. courier null: a manual order at 'processed' also has a plan.
  if o.status = 'processed' and o.process_plan is not null and o.courier is null then
    return jsonb_build_object('status', o.status, 'refund_id', o.process_plan -> 'refund_id',
                              'all_unavailable', o.process_plan -> 'all_unavailable', 'changed', false,
                              'sr_order_id', null);
  end if;
  -- Retry after a lost response when nothing was available: the order is already cancelled.
  -- Marker is this function's own cancel event (from 'paid', same refund) on a courier-less plan:
  -- a plain cancel keeps all_unavailable false, prepare_process cancels from 'processing', and
  -- manual_process puts its courier in the plan. sr_order_id again, so the caller can retry the
  -- Shiprocket cancel.
  if o.status = 'cancelled' and o.process_plan ->> 'all_unavailable' = 'true' and not o.process_plan ? 'courier'
     and exists (select 1 from public.order_events e
                  where e.order_id = o.id and e.kind = 'cancelled' and e.from_status = 'paid'
                    and e.data ->> 'reason' = 'no item available'
                    and e.data -> 'refund_id' = o.process_plan -> 'refund_id') then
    return jsonb_build_object('status', o.status, 'refund_id', o.process_plan -> 'refund_id',
                              'all_unavailable', true, 'changed', false, 'sr_order_id', o.sr_order_id);
  end if;
  if o.fulfilment <> 'ship' then
    raise exception 'confirm_stock: order % is not a ship order', o.order_ref;
  end if;
  if o.status <> 'paid' or o.op_action is not null or o.courier is not null then
    raise exception 'confirm_stock: order must be paid with no action in progress and no courier chosen (status %, op %, courier %)',
      o.status, o.op_action, o.courier;
  end if;
  if exists (select 1 from public.order_items i where i.order_id = o.id and i.stock_taken > 0 and i.available_qty is null) then
    raise exception 'availability not set for every item';
  end if;

  v_plan := public._online_build_plan(o, p_actor);
  v_refund := v_plan -> 'refund_id';
  if (v_plan ->> 'all_unavailable')::boolean then
    update public.orders set status = 'cancelled', process_plan = v_plan, updated_at = now() where id = o.id;
    perform public._online_event(o.id, 'cancelled', 'paid', 'cancelled', p_actor,
      jsonb_build_object('reason', 'no item available', 'refund_id', v_refund));
    return jsonb_build_object('status', 'cancelled', 'refund_id', v_refund, 'all_unavailable', true,
                              'changed', true, 'sr_order_id', o.sr_order_id);
  end if;

  update public.orders set status = 'processed', process_plan = v_plan, process_error = null, updated_at = now()
   where id = o.id;
  perform public._online_event(o.id, 'processed', 'paid', 'processed', p_actor,
    jsonb_build_object('refund_id', v_refund));
  return jsonb_build_object('status', 'processed', 'refund_id', v_refund, 'all_unavailable', false,
                            'changed', true, 'sr_order_id', o.sr_order_id);
end;
$$;

-- ---------- claim: process from processed, cancel from processed ----------
create or replace function public.online_order_claim(
  p_order_id uuid, p_action text, p_actor uuid, p_op_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_target text;
  v_from text;
begin
  if p_action is null or p_action not in ('process', 'cancel', 'send_back', 'rebook') then
    raise exception 'online_order_claim: bad action %', p_action;
  end if;
  v_target := case p_action when 'process' then 'processing' when 'cancel' then 'cancelling' end;
  if p_op_key is null or p_op_key = '' then raise exception 'online_order_claim: op key required'; end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  v_from := o.status;

  -- Store pickup never goes through Shiprocket, and a manual order has no Shiprocket shipment
  -- to send back or rebook: only cancel may claim either.
  if (o.fulfilment = 'pickup' or o.courier in ('porter', 'self')) and p_action <> 'cancel' then
    return jsonb_build_object('claimed', false, 'resumed', false, 'reason', 'status',
      'status', o.status, 'order', public._order_ops_json(o));
  end if;

  -- Admin ops on an order that already holds the same kind of op: resume / busy / take over.
  if p_action in ('send_back', 'rebook') and o.op_action = p_action then
    if o.op_key = p_op_key then
      update public.orders set op_lease_until = now() + interval '5 minutes', updated_at = now()
       where id = o.id returning * into o;
      return jsonb_build_object('claimed', true, 'resumed', true, 'op_key', o.op_key, 'op_action', o.op_action,
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    if not coalesce(o.op_lease_until < now(), false) then
      return jsonb_build_object('claimed', false, 'resumed', false, 'reason', 'busy',
        'op_key', o.op_key, 'op_action', o.op_action, 'lease_until', o.op_lease_until,
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    update public.orders set op_key = p_op_key, op_actor = p_actor,
           op_lease_until = now() + interval '5 minutes', updated_at = now()
     where id = o.id returning * into o;
    perform public._online_event(o.id, 'claim_takeover', v_from, o.status, p_actor,
      jsonb_build_object('action', p_action, 'op_key', p_op_key));
    return jsonb_build_object('claimed', true, 'resumed', true, 'op_key', o.op_key, 'op_action', o.op_action,
      'status', o.status, 'order', public._order_ops_json(o));
  end if;

  if p_action = 'send_back' then
    if o.status <> 'processing' then
      return jsonb_build_object('claimed', false, 'resumed', false, 'reason', 'status',
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    if o.op_action is distinct from 'process' or not coalesce(o.op_lease_until < now(), false) then
      return jsonb_build_object('claimed', false, 'resumed', false,
        'reason', case when o.op_action is distinct from 'process' then 'other_action' else 'busy' end,
        'op_key', o.op_key, 'op_action', o.op_action, 'lease_until', o.op_lease_until,
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    -- A fresh key is what fences out the stalled Process worker.
    if o.op_key = p_op_key then raise exception 'online_order_claim: send_back needs a new op key'; end if;
    update public.orders set op_key = p_op_key, op_action = 'send_back', op_actor = p_actor,
           op_lease_until = now() + interval '5 minutes', updated_at = now()
     where id = o.id returning * into o;
    perform public._online_event(o.id, 'claimed', v_from, o.status, p_actor,
      jsonb_build_object('action', p_action, 'op_key', p_op_key));
    return jsonb_build_object('claimed', true, 'resumed', false, 'op_key', o.op_key, 'op_action', o.op_action,
      'status', o.status, 'order', public._order_ops_json(o));
  end if;

  if p_action = 'rebook' then
    if o.status not in ('packed', 'shipped', 'out_for_delivery') then
      return jsonb_build_object('claimed', false, 'resumed', false, 'reason', 'status',
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    if o.op_action is not null then
      return jsonb_build_object('claimed', false, 'resumed', false, 'reason', 'other_action',
        'op_key', o.op_key, 'op_action', o.op_action, 'lease_until', o.op_lease_until,
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    update public.orders set op_key = p_op_key, op_action = 'rebook', op_actor = p_actor,
           op_lease_until = now() + interval '5 minutes', updated_at = now()
     where id = o.id returning * into o;
    perform public._online_event(o.id, 'claimed', v_from, o.status, p_actor,
      jsonb_build_object('action', p_action, 'op_key', p_op_key));
    return jsonb_build_object('claimed', true, 'resumed', false, 'op_key', o.op_key, 'op_action', o.op_action,
      'status', o.status, 'order', public._order_ops_json(o));
  end if;

  -- process / cancel (unchanged except: a same-key resume must also be the same action)
  if o.status in ('processing', 'cancelling') then
    if o.op_key = p_op_key and coalesce(o.op_action, '') = p_action then
      update public.orders set op_lease_until = now() + interval '5 minutes', updated_at = now()
       where id = o.id returning * into o;
      return jsonb_build_object('claimed', true, 'resumed', true, 'op_key', o.op_key, 'op_action', o.op_action,
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    if o.op_lease_until > now() or coalesce(o.op_action, '') <> p_action then
      return jsonb_build_object('claimed', false, 'resumed', false,
        'reason', case when coalesce(o.op_action, '') <> p_action then 'other_action' else 'busy' end,
        'op_key', o.op_key, 'op_action', o.op_action, 'lease_until', o.op_lease_until,
        'status', o.status, 'order', public._order_ops_json(o));
    end if;
    update public.orders set op_key = p_op_key, op_actor = p_actor,
           op_lease_until = now() + interval '5 minutes', updated_at = now()
     where id = o.id returning * into o;
    perform public._online_event(o.id, 'claim_takeover', v_from, o.status, p_actor,
      jsonb_build_object('action', p_action, 'op_key', p_op_key));
    return jsonb_build_object('claimed', true, 'resumed', true, 'op_key', o.op_key, 'op_action', o.op_action,
      'status', o.status, 'order', public._order_ops_json(o));
  end if;

  -- Process (choose a shipper) needs Confirm stock first: a Shiprocket order at 'processed'.
  -- Cancel: before any courier booking (paid, processed), a pickup order at the counter, or a
  -- manual order that has not left the shop. A Shiprocket 'packed' order has a booked courier: no.
  -- coalesce: courier is null on Shiprocket orders, and a null here would let the claim through.
  if not ((p_action = 'process' and o.status = 'processed' and o.courier is null)
          or (p_action = 'cancel' and o.status in ('paid', 'processed'))
          or (p_action = 'cancel' and o.status = 'ready_for_pickup')
          or (p_action = 'cancel' and o.status = 'packed' and coalesce(o.courier, '') in ('porter', 'self'))) then
    return jsonb_build_object('claimed', false, 'resumed', false, 'reason', 'status',
      'status', o.status, 'order', public._order_ops_json(o));
  end if;

  update public.orders set status = v_target, op_key = p_op_key, op_action = p_action, op_actor = p_actor,
         op_lease_until = now() + interval '5 minutes', process_error = null, updated_at = now()
   where id = o.id returning * into o;
  perform public._online_event(o.id, 'claimed', v_from, v_target, p_actor,
    jsonb_build_object('action', p_action, 'op_key', p_op_key));
  return jsonb_build_object('claimed', true, 'resumed', false, 'op_key', o.op_key, 'op_action', o.op_action,
    'status', o.status, 'order', public._order_ops_json(o));
end;
$$;

-- ---------- customer step times: Processed stays on Confirm stock ----------
create or replace function public._order_tracking_json(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'status_times',
      coalesce((
        select jsonb_object_agg(t.to_status, t.happened_at)
          from (
            -- processed: the first Confirm stock of this attempt. A booking that fails back to
            -- 'processed' or a send back is the same attempt; only a rebook starts a new one.
            select e.to_status,
                   case when e.to_status = 'processed' then min(e.created_at) else max(e.created_at) end as happened_at
              from public.order_events e
             where e.order_id = o.id
               and e.to_status <> e.from_status
               and e.to_status in ('paid', 'processing', 'processed', 'ready_for_pickup', 'packed',
                                   'shipped', 'out_for_delivery', 'delivered')
               and case when e.to_status = 'paid' then e.kind = 'paid'
                        when e.to_status = 'processed' then
                          e.id > coalesce((select max(r.id) from public.order_events r
                                            where r.order_id = o.id and r.kind = 'rebooked'), 0)
                        else e.id > coalesce((select max(r.id) from public.order_events r
                                               where r.order_id = o.id and r.kind in ('sent_back', 'rebooked')), 0)
                   end
             group by e.to_status
          ) t), '{}'::jsonb)
      || case when o.delivered_at is not null then jsonb_build_object('delivered', o.delivered_at) else '{}'::jsonb end,
    'delivery_city', case when o.fulfilment = 'ship' then nullif(btrim(o.address ->> 'city'), '') end,
    'delivery_pincode', case when o.fulfilment = 'ship' then nullif(btrim(o.address ->> 'pincode'), '') end,
    'item_images',
      coalesce((
        select jsonb_object_agg(i.line_no::text, photo.imageurl)
          from public.order_items i
          cross join lateral (
            select p.imageurl
              from public.productimages p
             where p.productid = i.productid and btrim(p.imageurl) <> ''
             order by (p.productcolor = i.color) is true desc, p.displayorder nulls last, p.imageid
             limit 1
          ) photo
         where i.order_id = o.id), '{}'::jsonb))
    from public.orders o
   where o.id = p_order_id
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public._online_build_plan(public.orders, uuid)',
    'public.online_order_prepare_process(uuid, uuid)',
    'public.online_order_confirm_stock(uuid, uuid)',
    'public.online_order_claim(uuid, text, uuid, text)',
    'public._order_tracking_json(uuid)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
