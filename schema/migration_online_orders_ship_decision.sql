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
--   Shiprocket order (courier null) at 'processed' with a saved choice (chosen_courier_id set);
--   it no longer claims from 'paid'. Resume and takeover are unchanged. 'cancel'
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

  -- Process (choose a shipper) needs Confirm stock first: a Shiprocket order at 'processed', with
  -- the shipper saved by online_order_set_choice (the booking uses it, never a guess).
  -- Cancel: before any courier booking (paid, processed), a pickup order at the counter, or a
  -- manual order that has not left the shop. A Shiprocket 'packed' order has a booked courier: no.
  -- coalesce: courier is null on Shiprocket orders, and a null here would let the claim through.
  if not ((p_action = 'process' and o.status = 'processed' and o.courier is null and o.chosen_courier_id is not null)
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

-- =====================================================================
-- Ship decision, part 2: the saved shipper choice, failure before an AWB and Send back return the
-- order to 'processed', and Porter / own delivery is chosen from 'processed' straight to 'packed'.
--
-- ============================== CONTRACT ==============================
-- orders gains (all nullable): package_weight_kg numeric(5,1) 0.1–30, package_length_cm,
--   package_breadth_cm, package_height_cm int 1–150, chosen_courier_id int (Shiprocket
--   courier_company_id), chosen_rate numeric(10,2) >= 0, porter_fare numeric(10,2) >= 0,
--   awb_attempted_at timestamptz (set just before the edge asks Shiprocket for an AWB). Admins
--   read them through the existing table-level select grant on orders (RLS admin-only); nothing
--   else is granted.
-- online_order_set_choice(p_order_id uuid, p_actor uuid, p_package jsonb, p_courier_id int,
--   p_rate numeric) returns void
--   p_package is the edge's PackageInput {weightKg, lengthCm, breadthCm, heightCm}; every key and
--   p_courier_id required. Shiprocket order (courier null) at 'processed' with no op. Writes the
--   package, chosen_courier_id and chosen_rate (porter_fare untouched), clears process_error.
--   Event 'choice' processed → processed {package, courier_id, rate}. Out-of-range package →
--   check_violation.
-- online_order_return_to_processed(p_order_id uuid, p_actor uuid, p_op_key text, p_error text)
--   returns void
--   A Choose that failed before an AWB. Fenced by op key; status 'processing', op_action
--   'process', awb null and awb_attempted_at null (an AWB call that got no answer may have
--   booked one), else raises. → 'processed', op_* cleared, process_error = p_error,
--   sr_updated_at null (the next Choose sends its package again). Plan, refunds, Shiprocket
--   order, package and choice kept. Event 'choose_failed' processing → processed {error, op_key}.
-- online_order_checkpoint: as migration_online_orders_rebook.sql plus step 'awb_attempt'
--   (fenced like 'awb', status 'processing', write-once: sets awb_attempted_at = now() if null).
--   The edge writes it right before the AWB call, so a later failure never returns the order to
--   'processed' (a drift found on Retry stays 'processing' with process_error for Send back).
--   'sr_create' / 'sr_create_failed' are also accepted at 'processed' (a payment-time create
--   still in flight when Confirm stock commits).
-- _online_resend_reset(p_order_id uuid, p_status text): as before, and also clears
--   awb_attempted_at, chosen_courier_id and chosen_rate (a rebook books again from a fresh choice). Package kept.
--   p_status 'processed' keeps process_plan and available_qty (the one body serves both resets).
-- _online_resend_reset_processed(p_order_id uuid): send back of a Choose =
--   _online_resend_reset(p_order_id, 'processed'): same clears, but keeps process_plan,
--   available_qty, stock_taken and the package; clears chosen_courier_id and chosen_rate;
--   shipped_qty 0; status 'processed'.
-- online_order_send_back: unchanged except the order returns to 'processed' (plan kept) via
--   _online_resend_reset_processed, event 'sent_back' processing → processed. An order claimed
--   before Confirm stock existed (no plan) still goes back to 'paid' as before, since its shelf
--   check never produced a plan or refunds. The lost-response repeat accepts either status.
-- online_order_choose_manual(p_order_id uuid, p_actor uuid, p_courier text, p_fare numeric)
--   returns jsonb {status, sr_order_id, changed}. p_courier 'porter' | 'self'. Order at
--   'processed', courier null, no op. Sets courier, courier_name ('Porter' | 'Bindal''s
--   Creation'), porter_fare (Porter only, null allowed), clears chosen_courier_id, chosen_rate and
--   process_error, status 'packed'. Plan kept; no bill, no shipped_qty (the bill is made when
--   online_order_manual_advance crosses into 'shipped'). Event 'packed' processed → packed
--   {courier, porter_fare}. sr_order_id (first call only) is the Shiprocket order made at payment,
--   which the caller cancels best effort. Repeat (status 'packed', same courier) → changed=false,
--   sr_order_id null, no writes.
-- Execute granted to service_role only.
-- =====================================================================

alter table public.orders
  add column if not exists package_weight_kg numeric(5,1) check (package_weight_kg between 0.1 and 30),
  add column if not exists package_length_cm int check (package_length_cm between 1 and 150),
  add column if not exists package_breadth_cm int check (package_breadth_cm between 1 and 150),
  add column if not exists package_height_cm int check (package_height_cm between 1 and 150),
  add column if not exists chosen_courier_id int,
  add column if not exists chosen_rate numeric(10,2) check (chosen_rate >= 0),
  add column if not exists porter_fare numeric(10,2) check (porter_fare >= 0),
  add column if not exists awb_attempted_at timestamptz;

-- ---------- save the shipper choice ----------
create or replace function public.online_order_set_choice(
  p_order_id uuid, p_actor uuid, p_package jsonb, p_courier_id int, p_rate numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
begin
  if p_package is null or not (p_package ?& array['weightKg', 'lengthCm', 'breadthCm', 'heightCm']) then
    raise exception 'set_choice: package needs weightKg, lengthCm, breadthCm and heightCm';
  end if;
  if p_courier_id is null then
    raise exception 'set_choice: courier required';
  end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  if o.status <> 'processed' or o.courier is not null or o.op_action is not null then
    raise exception 'set_choice: order must be processed for Shiprocket with no action in progress (status %, courier %, op %)',
      o.status, o.courier, o.op_action;
  end if;

  update public.orders set
    package_weight_kg = (p_package ->> 'weightKg')::numeric,
    package_length_cm = (p_package ->> 'lengthCm')::int,
    package_breadth_cm = (p_package ->> 'breadthCm')::int,
    package_height_cm = (p_package ->> 'heightCm')::int,
    chosen_courier_id = p_courier_id, chosen_rate = p_rate, process_error = null, updated_at = now()
   where id = o.id;
  perform public._online_event(o.id, 'choice', o.status, o.status, p_actor,
    jsonb_build_object('package', p_package, 'courier_id', p_courier_id, 'rate', p_rate));
end;
$$;

-- ---------- checkpoint: record the AWB request ----------
-- As migration_online_orders_rebook.sql plus 'awb_attempt'. Once an AWB has been asked for, a
-- failure (even with no answer) keeps the order 'processing' for Retry / Send back: a Choose
-- that went back to 'processed' could book a second AWB with another courier.
create or replace function public.online_order_checkpoint(
  p_order_id uuid, p_step text, p_data jsonb, p_op_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_skip boolean := false;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_event jsonb;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;

  -- Operation steps always need the owning key; shared steps are fenced when a key is given
  -- (Process passes its key; the shiprocket_create job and webhooks pass none).
  if (p_step in ('sr_update', 'awb_attempt', 'awb', 'pickup', 'manifest', 'label', 'sr_cancelled')
      and (p_op_key is null or o.op_key is distinct from p_op_key))
     or (p_step in ('error', 'sr_create', 'sr_create_failed')
      and p_op_key is not null and o.op_key is distinct from p_op_key) then
    raise exception 'checkpoint %: stale operation', p_step;
  end if;
  v_event := jsonb_build_object('step', p_step, 'data', d);

  if p_step = 'cf_order' then
    if o.status <> 'pending_payment' then raise exception 'checkpoint cf_order: order is %', o.status; end if;
    v_skip := o.cf_order_id is not null;
    if not v_skip then
      update public.orders set cf_order_id = d ->> 'cf_order_id', updated_at = now() where id = o.id;
    end if;
  elsif p_step in ('sr_create', 'sr_create_failed') then
    -- 'processed': a payment-time create still in flight when Confirm stock commits must be
    -- recorded, or its Shiprocket order is orphaned and Choose creates a second one.
    if o.status not in ('paid', 'processed', 'processing', 'cancelling') then
      raise exception 'checkpoint %: order is %', p_step, o.status;
    end if;
    -- A keyless (job) create landing during send back / rebook must not write ids that the
    -- op is about to clear; skipping lets the job settle.
    v_skip := o.sr_order_id is not null or coalesce(o.op_action, '') in ('send_back', 'rebook');
    if not v_skip and p_step = 'sr_create' then
      update public.orders set sr_order_id = d ->> 'sr_order_id', sr_shipment_id = d ->> 'sr_shipment_id',
             sr_sync_status = 'ok', sr_last_error = null, updated_at = now() where id = o.id;
    elsif not v_skip then
      update public.orders set sr_sync_status = 'failed', sr_last_error = d ->> 'error', updated_at = now() where id = o.id;
    end if;
  elsif p_step = 'error' then
    if o.status not in ('paid', 'processing', 'cancelling') then
      raise exception 'checkpoint error: order is %', o.status;
    end if;
    update public.orders set process_error = d ->> 'error', op_lease_until = now(), updated_at = now() where id = o.id;
  elsif p_step = 'sr_cancelled' then
    if coalesce(o.op_action, '') not in ('send_back', 'rebook') then
      raise exception 'checkpoint sr_cancelled: no send back / rebook in progress (op %)', o.op_action;
    end if;
    -- Recorded once per op, so a retry with the same key never cancels twice.
    v_skip := o.sr_cancelled_op_key is not distinct from p_op_key;
    v_event := jsonb_build_object('step', p_step, 'op_key', p_op_key, 'data', jsonb_build_object(
      'at', now(), 'awb', coalesce(nullif(d ->> 'awb', ''), o.awb),
      'sr_order_id', coalesce(nullif(d ->> 'sr_order_id', ''), o.sr_order_id)));
    if not v_skip then
      update public.orders set sr_cancelled_op_key = p_op_key, updated_at = now() where id = o.id;
    end if;
  elsif p_step in ('sr_update', 'awb_attempt', 'awb', 'pickup', 'manifest', 'label') then
    if o.status <> 'processing' then raise exception 'checkpoint %: order is %', p_step, o.status; end if;
    if p_step = 'sr_update' then
      v_skip := o.sr_updated_at is not null;
      if not v_skip then update public.orders set sr_updated_at = now() where id = o.id; end if;
    elsif p_step = 'awb_attempt' then
      -- First AWB request only: from here an AWB may exist even when the call got no answer.
      v_skip := o.awb_attempted_at is not null;
      if not v_skip then update public.orders set awb_attempted_at = now() where id = o.id; end if;
    elsif p_step = 'awb' then
      v_skip := o.awb is not null;
      if not v_skip then
        if coalesce(d ->> 'awb', '') = '' then raise exception 'checkpoint awb: awb required'; end if;
        update public.orders set awb = d ->> 'awb', courier_id = nullif(d ->> 'courier_id', '')::int,
               courier_name = d ->> 'courier_name' where id = o.id;
      end if;
    elsif p_step = 'pickup' then
      v_skip := o.pickup_requested_at is not null;
      if not v_skip then update public.orders set pickup_requested_at = now() where id = o.id; end if;
    elsif p_step = 'manifest' then
      v_skip := o.manifest_url is not null;
      if not v_skip then
        if coalesce(d ->> 'manifest_url', '') = '' then raise exception 'checkpoint manifest: manifest_url required'; end if;
        update public.orders set manifest_url = d ->> 'manifest_url' where id = o.id;
      end if;
    else
      v_skip := o.label_url is not null;
      if not v_skip then
        if coalesce(d ->> 'label_url', '') = '' then raise exception 'checkpoint label: label_url required'; end if;
        update public.orders set label_url = d ->> 'label_url' where id = o.id;
      end if;
    end if;
    update public.orders set updated_at = now() where id = o.id;
  else
    raise exception 'online_order_checkpoint: unknown step %', p_step;
  end if;

  if not v_skip then
    perform public._online_event(o.id, 'checkpoint', o.status, o.status, null, v_event);
  end if;
  return jsonb_build_object('step', p_step, 'skipped', v_skip);
end;
$$;


-- ---------- a Choose that failed before an AWB ----------
-- Before the AWB nothing is booked, so the order goes back to the Choose step with its plan and
-- refunds. After the AWB it stays 'processing' for Retry, so a second paid AWB is never booked.
create or replace function public.online_order_return_to_processed(
  p_order_id uuid, p_actor uuid, p_op_key text, p_error text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  if p_op_key is null or o.op_key is distinct from p_op_key then
    raise exception 'return_to_processed: stale operation';
  end if;
  if o.status <> 'processing' or coalesce(o.op_action, '') <> 'process' then
    raise exception 'return_to_processed: order has no Choose in progress (status %, op %)', o.status, o.op_action;
  end if;
  if o.awb is not null then
    raise exception 'return_to_processed: AWB % already assigned — Retry instead', o.awb;
  end if;
  if o.awb_attempted_at is not null then
    raise exception 'return_to_processed: AWB already requested at % (it may exist) — Retry or Send back instead',
      o.awb_attempted_at;
  end if;

  update public.orders set status = 'processed', process_error = p_error, sr_updated_at = null,
         op_key = null, op_action = null, op_actor = null, op_lease_until = null, updated_at = now()
   where id = o.id;
  perform public._online_event(o.id, 'choose_failed', 'processing', 'processed', p_actor,
    jsonb_build_object('error', p_error, 'op_key', p_op_key));
end;
$$;

-- ---------- resend resets ----------
-- As migration_online_orders_rebook.sql, plus the saved choice (a rebook chooses again), and one
-- body for both targets so a booking column is cleared the same way on every resend:
-- p_status 'processed' (send back of a Choose) keeps the shelf check, i.e. process_plan and
-- available_qty; any other status clears them for a new shelf check.
create or replace function public._online_resend_reset(p_order_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.orders set
    sr_order_id = null, sr_shipment_id = null, sr_updated_at = null, sr_sync_status = null, sr_last_error = null,
    awb = null, courier_id = null, courier_name = null, pickup_requested_at = null,
    manifest_url = null, label_url = null,
    process_plan = case when p_status = 'processed' then process_plan end,
    process_error = null, problem = null,
    tracking_status_id = null, tracking_label = null, tracking_updated_at = null,
    sr_attempt = sr_attempt + 1, sr_cancelled_op_key = null, manual_cancel_confirmed_by = null,
    op_key = null, op_action = null, op_actor = null, op_lease_until = null,
    chosen_courier_id = null, chosen_rate = null, awb_attempted_at = null,
    status = p_status, updated_at = now()
   where id = p_order_id;
  update public.order_items set available_qty = case when p_status = 'processed' then available_qty end,
                                shipped_qty = 0
   where order_id = p_order_id;
  update public.order_items i set status = public._item_status(i) where i.order_id = p_order_id;
end;
$$;

-- Send back of a Choose: the shelf check stands and the order goes back to Choose shipper.
-- Callers hold the row lock and checked the op-key fence.
create or replace function public._online_resend_reset_processed(p_order_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select public._online_resend_reset(p_order_id, 'processed')
$$;

-- ---------- send back: to processed ----------
create or replace function public.online_order_send_back(p_order_id uuid, p_actor uuid, p_op_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_done jsonb;
  v_to text;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  -- Retry after a lost response: only the op that finalized may see success (its event carries
  -- the old ids); any other key falls through to the fence below.
  if o.status in ('paid', 'processed') and o.op_action is null and p_op_key is not null then
    select data into v_done from public.order_events
     where order_id = o.id and kind = 'sent_back' and data ->> 'op_key' = p_op_key
     order by created_at desc limit 1;
    if found then
      return jsonb_build_object('status', o.status, 'old_sr_order_id', v_done ->> 'old_sr_order_id',
                                'old_awb', v_done ->> 'old_awb');
    end if;
  end if;
  if p_op_key is null or o.op_key is distinct from p_op_key then
    raise exception 'send_back: stale operation';
  end if;
  if o.status <> 'processing' or coalesce(o.op_action, '') <> 'send_back' then
    raise exception 'send_back: order has no send_back in progress (status %, op %)', o.status, o.op_action;
  end if;
  if not ((o.sr_order_id is null and o.awb is null)
          or o.sr_cancelled_op_key is not distinct from p_op_key
          or o.manual_cancel_confirmed_by is not null) then
    raise exception 'send_back: courier booking not cancelled yet';
  end if;

  -- Units refunded as unavailable (prepare_process ran, so a plan exists) were never on the shelf;
  -- the rest are held for the next check. Without a plan nothing was refunded yet: keep every unit
  -- held so the next shelf check refunds what is missing.
  update public.order_items set stock_taken = case when o.process_plan is null then stock_taken
                                                   else coalesce(available_qty, stock_taken) end
   where order_id = o.id;
  -- With a plan (every order claimed since Confirm stock) the shelf check stands: back to Choose.
  -- Without one (claimed from 'paid' before this migration) the shelf check runs again.
  if o.process_plan is not null then
    v_to := 'processed';
    perform public._online_resend_reset_processed(o.id);
  else
    v_to := 'paid';
    perform public._online_resend_reset(o.id, 'paid');
  end if;
  perform public._online_event(o.id, 'sent_back', 'processing', v_to, p_actor,
    jsonb_build_object('old_sr_order_id', o.sr_order_id, 'old_sr_shipment_id', o.sr_shipment_id,
                       'old_awb', o.awb, 'sr_attempt', o.sr_attempt + 1, 'op_key', p_op_key));
  return jsonb_build_object('status', v_to, 'old_sr_order_id', o.sr_order_id, 'old_awb', o.awb);
end;
$$;

-- ---------- choose Porter / own delivery ----------
-- One transaction under the row lock, no courier call, so no op lease (as manual_process). Packed
-- in one step (owner: choosing the shipper means it is packed).
create or replace function public.online_order_choose_manual(
  p_order_id uuid, p_actor uuid, p_courier text, p_fare numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_fare numeric;
begin
  if p_courier is null or p_courier not in ('porter', 'self') then
    raise exception 'choose_manual: courier must be porter or self';
  end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  -- Retry after a lost response.
  if o.status = 'packed' and o.courier = p_courier then
    return jsonb_build_object('status', o.status, 'sr_order_id', null, 'changed', false);
  end if;
  if o.status <> 'processed' or o.courier is not null or o.op_action is not null then
    raise exception 'choose_manual: order must be processed for Shiprocket with no action in progress (status %, courier %, op %)',
      o.status, o.courier, o.op_action;
  end if;

  v_fare := case when p_courier = 'porter' then p_fare end;
  update public.orders set status = 'packed', courier = p_courier,
         courier_name = case p_courier when 'porter' then 'Porter' else 'Bindal''s Creation' end,
         porter_fare = v_fare, chosen_courier_id = null, chosen_rate = null, process_error = null,
         updated_at = now()
   where id = o.id;
  perform public._online_event(o.id, 'packed', 'processed', 'packed', p_actor,
    jsonb_build_object('courier', p_courier, 'porter_fare', v_fare));
  return jsonb_build_object('status', 'packed', 'sr_order_id', o.sr_order_id, 'changed', true);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.online_order_set_choice(uuid, uuid, jsonb, integer, numeric)',
    'public.online_order_return_to_processed(uuid, uuid, text, text)',
    'public.online_order_checkpoint(uuid, text, jsonb, text)',
    'public._online_resend_reset(uuid, text)',
    'public._online_resend_reset_processed(uuid)',
    'public.online_order_send_back(uuid, uuid, text)',
    'public.online_order_choose_manual(uuid, uuid, text, numeric)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
