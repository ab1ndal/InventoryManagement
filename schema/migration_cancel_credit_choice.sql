-- Cancel: who asked, and the customer's refund choice (owner rule 2026-12-12).
--   Shop cancels (unavailable, can't deliver, fraud, our decision): refund to the original payment
--   at once (unchanged from migration_refund_owner_rules.sql).
--   Customer asks to cancel before the order ships: refund to the original payment (default) or
--   instant store credit. Credit completes at once and enqueues refund_notify:<id>:completed (the
--   trigger in migration_online_orders_refunds.sql), the same "added as store credit" email the
--   choice link sends; original enqueues refund_notify:<id>:initiated ("refund started").
-- online_order_cancel(uuid, uuid, text) stays: it is now the shop / original form of the new one.
-- Depends on: migration_online_orders_pickup.sql (cancel body), migration_online_orders_ship_decision.sql
-- (claim), migration_refund_owner_rules.sql (6-arg _online_refund_create).

-- p_requested_by: 'shop' | 'customer'. p_refund_choice: 'original' | 'store_credit'; store credit
-- only when the customer asked and the order had not shipped when the cancel was claimed.
-- A repeat call on a cancelled order returns its cancel refund, whatever the arguments.
create or replace function public.online_order_cancel(
  p_order_id uuid, p_actor uuid, p_reason text, p_requested_by text, p_refund_choice text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  it public.order_items;
  v_units jsonb := '[]'::jsonb;
  v_back int;
  v_refund uuid;
  v_from text;
  v_before text;
begin
  if p_requested_by is null or p_requested_by not in ('shop', 'customer') then
    raise exception 'requested_by must be shop or customer';
  end if;
  if p_refund_choice is null or p_refund_choice not in ('original', 'store_credit') then
    raise exception 'refund choice must be original or store_credit';
  end if;
  if p_refund_choice = 'store_credit' and p_requested_by <> 'customer' then
    raise exception 'store credit is only for a cancel the customer asked for';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order % not found', p_order_id; end if;
  if o.status = 'cancelled' then
    return (select r.id from public.order_refunds r where r.order_id = o.id and r.reason = 'cancel');
  end if;
  if not (o.status = 'paid' or (o.status = 'cancelling' and o.op_action = 'cancel')) then
    raise exception 'cancel is only allowed for paid orders (now %)', o.status;
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'cancel reason is required'; end if;
  v_from := o.status;

  -- Status before the cancel claim: the claim moved it to 'cancelling'.
  v_before := case when o.status = 'paid' then 'paid' else
    (select e.from_status from public.order_events e
      where e.order_id = o.id and e.kind = 'claimed' and e.data ->> 'action' = 'cancel'
      order by e.id desc limit 1) end;
  if p_refund_choice = 'store_credit'
     and coalesce(v_before, '') not in ('paid', 'processed', 'packed', 'ready_for_pickup') then
    raise exception 'store credit is only offered before the order ships (was %)', v_before;
  end if;

  for it in select * from public.order_items where order_id = o.id order by variantid, line_no loop
    if it.qty - it.refunded_qty > 0 then
      v_units := v_units || jsonb_build_object('item_id', it.id, 'units', it.qty - it.refunded_qty);
    end if;
    -- units marked not available were never on the shelf: no stock back for them
    v_back := coalesce(it.available_qty, it.stock_taken);
    if v_back > 0 then
      perform public._stock_apply(it.variantid, v_back);
    end if;
  end loop;

  v_refund := public._online_refund_create(o.id, 'cancel', v_units, true, p_actor, p_refund_choice);
  -- Only a rebooked order or a pickup order already marked ready is cancellable while holding a bill.
  if v_refund is not null and o.bill_id is not null then
    perform public._online_bill_offset(v_refund,
      case when o.fulfilment = 'pickup' then 'Pickup cancelled' else 'Cancel after rebook' end, true);
  end if;
  update public.orders set status = 'cancelled', op_key = null, op_action = null, op_actor = null,
         op_lease_until = null, updated_at = now() where id = o.id;
  perform public._online_event(o.id, 'cancelled', v_from, 'cancelled', p_actor,
    jsonb_build_object('reason', p_reason, 'refund_id', v_refund, 'requested_by', p_requested_by,
      'refund_choice', p_refund_choice));
  return v_refund;
end;
$$;

-- Old form: a shop-side cancel, refunded to the original payment (as before this migration).
create or replace function public.online_order_cancel(p_order_id uuid, p_actor uuid, p_reason text)
returns uuid
language sql
security definer
set search_path = public
as $$
  select public.online_order_cancel(p_order_id, p_actor, p_reason, 'shop', 'original')
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.online_order_cancel(uuid, uuid, text, text, text)',
    'public.online_order_cancel(uuid, uuid, text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
