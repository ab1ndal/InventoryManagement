-- Create the Shiprocket order at booking, not at payment.
-- Until now a paid ship order queued a shiprocket_create job, so every order appeared in
-- Shiprocket the moment it was paid. An order then sent by Porter or own delivery left a
-- Shiprocket order that the app had to cancel (WEB-000013, 2026-12-03), and Shiprocket's
-- buyer WhatsApp/SMS add-ons can act on it meanwhile. Choose shipper with a Shiprocket courier
-- already creates the order inline when it is missing (processOrder -> ensureSrOrder), with the
-- measured package, so payment no longer needs to.
-- Run after migration_online_orders_gift_code.sql. Idempotent; no BEGIN/COMMIT.
--
-- ============================== CONTRACT ==============================
-- online_order_confirm_payment: starts from the live definition (pg_get_functiondef,
--   2026-12-03, identical to migration_online_orders_holds.sql) verbatim; only change: no
--   shiprocket_create job is queued. email_confirmed and email_shop are queued as before.
--   Grants are unchanged (create or replace keeps them).
-- Orders paid before this migration keep their Shiprocket order; the existing cancel paths
--   (Porter / own delivery, nothing left to ship, Cancel) still handle them.
-- =====================================================================

create or replace function public.online_order_confirm_payment(
  p_order_ref text, p_cf_payment_id text, p_amount numeric, p_currency text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  it public.order_items;
  v_no_gateway boolean := p_cf_payment_id is null or p_cf_payment_id = 'NO_GATEWAY';
  v_pay_id text := case when p_cf_payment_id is null or p_cf_payment_id = 'NO_GATEWAY' then null else p_cf_payment_id end;
  v_from text;
  v_stock numeric;
  v_take int;
  v_others int;
  v_mine int;
  v_race jsonb := '[]'::jsonb;
  v_total_taken int := 0;
  v_refund uuid;
  v_voucher public.vouchers;
  v_left numeric(12,2);
  v_left_code text;
  v_usage bigint;
  v_cancel boolean;
begin
  select * into o from public.orders where order_ref = p_order_ref for update;
  if not found then
    raise exception 'order % not found', p_order_ref;
  end if;

  if o.status not in ('pending_payment', 'expired', 'payment_failed') then
    if (v_no_gateway and o.gateway_amount = 0) or o.cf_payment_id is not distinct from v_pay_id then
      return jsonb_build_object('result', 'already', 'order_id', o.id, 'order_ref', o.order_ref, 'status', o.status);
    end if;
    if v_no_gateway then
      raise exception 'payment mismatch: NO_GATEWAY confirm for order % that needs a gateway payment', o.order_ref;
    end if;
    perform public._online_event(o.id, 'duplicate_payment', o.status, o.status, null,
      jsonb_build_object('cf_payment_id', p_cf_payment_id, 'amount', p_amount));
    return jsonb_build_object('result', 'refund_required', 'reason', 'duplicate_payment',
      'amount', p_amount, 'order_ref', o.order_ref);
  end if;

  -- A late payment already judged unrecoverable stays refunded: a retried webhook
  -- must not confirm it later (the edge function has refunded it by then).
  if o.status in ('expired', 'payment_failed') and o.cf_payment_id is not null then
    return jsonb_build_object('result', 'refund_required',
      'reason', case when o.cf_payment_id = v_pay_id then 'holds_unavailable' else 'duplicate_payment' end,
      'amount', coalesce(p_amount, 0), 'order_ref', o.order_ref);
  end if;

  -- R4: the money must match exactly
  if v_no_gateway then
    if o.gateway_amount <> 0 or coalesce(p_amount, 0) <> 0 then
      raise exception 'payment mismatch: order % needs a gateway payment of %', o.order_ref, o.gateway_amount;
    end if;
  else
    if upper(coalesce(p_currency, '')) <> 'INR' then
      raise exception 'payment mismatch: currency % for order %', p_currency, o.order_ref;
    end if;
    if p_amount is null or round(p_amount, 2) <> o.gateway_amount then
      raise exception 'payment mismatch: amount % for order % (expected %)', p_amount, o.order_ref, o.gateway_amount;
    end if;
    if exists (select 1 from public.orders x where x.cf_payment_id = v_pay_id and x.id <> o.id) then
      raise exception 'payment mismatch: cf_payment_id % already used by another order', v_pay_id;
    end if;
  end if;

  -- B1 (review): the held voucher must still be ours and unredeemed. If it was spent
  -- elsewhere, fail the order (releasing its other holds) and have the caller refund.
  if o.status = 'pending_payment' and o.voucher_code is not null then
    perform 1 from public.vouchers v
     where v.voucher_id = o.voucher_code and v.held_order_id = o.id and coalesce(v.redeemed, false) = false
       for update;
    if not found then
      perform public.online_order_fail(o.order_ref, 'payment_failed', 'voucher no longer available');
      update public.orders set cf_payment_id = v_pay_id where id = o.id;
      return jsonb_build_object('result', 'refund_required', 'reason', 'holds_unavailable',
        'amount', coalesce(p_amount, 0), 'order_ref', o.order_ref);
    end if;
  end if;

  v_from := o.status;
  if o.status in ('expired', 'payment_failed') then
    -- Late payment: holds were released. Re-take them all or refund the payment.
    begin
      if o.credit_applied > 0 then
        perform public._store_credit_apply(o.customerid, -o.credit_applied, 'hold_retake', o.id::text, 'online', 'order');
      end if;
      if o.voucher_code is not null then
        update public.vouchers set held_order_id = o.id
         where voucher_id = o.voucher_code and coalesce(redeemed, false) = false
           and (held_order_id is null or held_order_id = o.id) and expiry_date >= current_date;
        if not found then raise exception 'voucher no longer available'; end if;
      end if;
      if o.promo_code is not null then
        update public.promo_reservations set status = 'held', updated_at = now()
         where order_id = o.id and status = 'released';
        if exists (select 1 from public.discounts d join public.discount_usage du on du.code = d.code
                    where d.code = o.promo_code and d.once_per_customer and du.customerid = o.customerid) then
          raise exception 'promo already used';
        end if;
      end if;
    exception when unique_violation or check_violation or raise_exception then
      update public.orders set cf_payment_id = v_pay_id,
             problem = 'Paid after expiry; credit/voucher/promo no longer available; payment refund required',
             updated_at = now() where id = o.id;
      perform public._online_event(o.id, 'refund_required', o.status, o.status, null,
        jsonb_build_object('reason', 'holds_unavailable', 'detail', sqlerrm, 'amount', p_amount,
                           'cf_payment_id', p_cf_payment_id));
      return jsonb_build_object('result', 'refund_required', 'reason', 'holds_unavailable',
        'amount', coalesce(p_amount, 0), 'order_ref', o.order_ref);
    end;
  end if;

  update public.orders set status = 'paid', paid_at = now(), cf_payment_id = v_pay_id, problem = null,
         updated_at = now()
   where id = o.id returning * into o;

  -- credit hold becomes spent (audit row; the balance was debited at the hold)
  if o.credit_applied > 0 then
    insert into public.store_credit_ledger (customerid, delta, balance_after, source, reason, ref_type, ref_id)
    select o.customerid, 0, round(coalesce(c.store_credit, 0)::numeric, 2), 'online', 'spent', 'order', o.id::text
      from public.customers c where c.customerid = o.customerid
    on conflict do nothing;
  end if;

  -- voucher consumed; unused value reissued (same expiry)
  if o.voucher_code is not null then
    update public.vouchers set redeemed = true, redeemed_at = now()
     where voucher_id = o.voucher_code and held_order_id = o.id and coalesce(redeemed, false) = false
    returning * into v_voucher;
    if not found then
      raise exception 'voucher % is no longer held by order %', o.voucher_code, o.order_ref;
    end if;
    v_left := v_voucher.value - o.voucher_applied;
    if v_left > 0 then
      v_left_code := public._issue_voucher(o.customerid, v_left, v_voucher.expiry_date,
                                           'Balance of voucher ' || o.voucher_code || ' from ' || o.order_ref);
      update public.orders set leftover_voucher_id = v_left_code where id = o.id;
    end if;
  end if;

  -- promo usage
  if o.promo_code is not null and o.customerid is not null and o.promo_usage_id is null then
    insert into public.discount_usage (customerid, code) values (o.customerid, o.promo_code)
    returning id into v_usage;
    update public.orders set promo_usage_id = v_usage where id = o.id;
    update public.promo_reservations set status = 'used', updated_at = now() where order_id = o.id and status = 'held';
  end if;

  -- stock: first paid wins, per unit; variants locked in a fixed order (no deadlocks).
  -- Units held for other shoppers / orders are not ours to take. This order's own held units
  -- are, even past their expiry, and win over other holds if a shop sale left fewer units
  -- than holds (least(v_mine, stock)). Without any holds this is the old rule.
  for it in select * from public.order_items where order_id = o.id order by variantid, line_no loop
    select stock into v_stock from public.productsizecolors where variantid = it.variantid for update;
    select coalesce(sum(h.qty) filter (where h.order_id is distinct from o.id and h.expires_at > now()), 0)::int,
           coalesce(sum(h.qty) filter (where h.order_id = o.id), 0)::int
      into v_others, v_mine
      from public.stock_holds h where h.variant_id = it.variantid;
    -- a variant on two lines: units taken by the earlier line used up that much of the hold
    v_mine := greatest(v_mine - coalesce((select sum(x.stock_taken) from public.order_items x
                                           where x.order_id = o.id and x.variantid = it.variantid
                                             and x.id <> it.id), 0)::int, 0);
    v_take := least(it.qty, greatest(floor(coalesce(v_stock, 0))::int - v_others,
                                     least(v_mine, floor(coalesce(v_stock, 0))::int), 0));
    if v_take > 0 then
      perform public._stock_apply(it.variantid, -v_take);
    end if;
    update public.order_items set stock_taken = v_take where id = it.id;
    v_total_taken := v_total_taken + v_take;
    if v_take < it.qty then
      v_race := v_race || jsonb_build_object('item_id', it.id, 'units', it.qty - v_take);
    end if;
  end loop;
  -- Taken (or lost to the race): either way the order no longer reserves anything.
  delete from public.stock_holds where order_id = o.id;

  v_cancel := v_total_taken = 0;
  if jsonb_array_length(v_race) > 0 then
    v_refund := public._online_refund_create(o.id, 'stock_race', v_race, v_cancel, null);
  end if;
  if v_cancel then
    update public.orders set status = 'cancelled', updated_at = now() where id = o.id;
  end if;

  perform public._online_event(o.id, 'paid', v_from, 'paid', null,
    jsonb_build_object('cf_payment_id', p_cf_payment_id, 'amount', p_amount, 'race_units', v_race));
  if v_cancel then
    perform public._online_event(o.id, 'cancelled', 'paid', 'cancelled', null,
      jsonb_build_object('reason', 'no stock for any item', 'refund_id', v_refund));
  end if;
  perform public._enqueue_job(o.id, 'email_confirmed');
  perform public._enqueue_job(o.id, 'email_shop');

  return jsonb_build_object('result', 'confirmed', 'order_id', o.id, 'order_ref', o.order_ref,
    'status', case when v_cancel then 'cancelled' else 'paid' end, 'race_units', v_race, 'refund_id', v_refund,
    'leftover_voucher', case when v_left_code is not null
      then jsonb_build_object('code', v_left_code, 'value', v_left) end);
end;
$$;
