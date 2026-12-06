-- Draft bill delete in one transaction.
--
-- The bills screen deleted a draft in five separate requests: read the status, delete the lines,
-- put stock back per variant through stock_adjust, delete the salespersons, delete the bill. A
-- failure part way left a draft with no lines and its stock already back, and the screen then
-- showed the bill again without them. It also never gave back manual-item stock
-- (schema/migration_manual_item_stock.sql), which the new-draft path now takes.
-- bill_delete_draft does all of it under the bill's row lock, so it happens whole or not at all.
--
-- What it does, mirroring bill_cancel's 'draft' mode (live definition 2026-12-05, from
-- schema/migration_manual_item_stock.sql) except that the bill is removed instead of marked:
--   - Refuses unless the bill is a draft (paymentstatus 'draft' and finalized false), the same
--     rule trg_bills_status_insert_delete enforces on any bills delete.
--   - Refuses a website bill (orders.bill_id), as bill_cancel does.
--   - Refuses a draft holding money: bill_payments rows, store credit, exchange credit or exchange
--     cash refund. bill_payments would cascade away with the bill and the credit would be lost;
--     Cancel (bill_cancel) is the path that hands those back. Drafts written by the screen and CLI
--     hold none of these (the bills triggers allow credit only through bill_save, which finishes
--     the bill, and bill_payments refuses a payment on a draft), so this only stops a bill in a
--     state nothing should produce.
--   - Stock back, as bill_cancel: the moves' sum when the bill has bill_stock_moves, else its
--     variant lines' quantity; manual lines give back their quantity unless stock_reduced is false.
--     stock_reduced null (bills saved before the column) counts as stock taken: the screen's
--     delete always restored stock for those (owner rule), so there is no restore_older option.
--     Each variant returned writes a 'bill_delete_draft' move, as bill_cancel writes 'bill_cancel'.
--   - Releases exchange credit pointing at the bill and any voucher redeemed on it, and deletes
--     its discount_usage rows, as bill_cancel does. Without this the vouchers foreign key would
--     refuse the delete and discount_usage (on delete set null) would keep counting the use.
--   - Deletes bill_items, bill_salespersons, then the bill. bill_slip_photos rows go with it
--     (on delete cascade), as they did before; the photo files stay in the bill-slips bucket.
-- No activity log is written here: the screen logs the delete after success, as before.
--
-- Errors use SQLSTATE P0001 with the code as the message and the cause in detail:
--   BILL_NOT_FOUND (also a retry after a delete whose response was lost), BILL_NOT_DRAFT,
--   BILL_ONLINE, BILL_HOLDS_MONEY, BILL_BAD_PAYLOAD.
-- A caller without access gets 42501. Lock and timeout errors pass through unchanged.
-- Tests: schema/test_bill_delete_draft.sql.

set local lock_timeout = '3s';

create or replace function public.bill_delete_draft(p_billid int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bill public.bills;
  v_has_moves boolean;
  v_restock boolean;
  v_variant uuid;
  v_manual text;
  v_qty numeric;
  v_after numeric;
  v_move_key uuid := gen_random_uuid();
  v_stock jsonb := '[]'::jsonb;
  v_exchanges_released int;
  v_voucher_released boolean;
  v_sqlstate text;
  v_message text;
begin
  if not public._is_staff_or_service() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_billid is null then
    raise exception 'BILL_BAD_PAYLOAD' using errcode = 'P0001', detail = 'billid is required';
  end if;

  begin
    select * into v_bill from public.bills where billid = p_billid for update;
    if not found then
      raise exception 'BILL_NOT_FOUND' using errcode = 'P0001', detail = p_billid::text;
    end if;

    if v_bill.paymentstatus is distinct from 'draft' or v_bill.finalized is distinct from false then
      raise exception 'BILL_NOT_DRAFT' using errcode = 'P0001',
        detail = jsonb_build_object('finalized', v_bill.finalized,
                                    'paymentstatus', v_bill.paymentstatus)::text;
    end if;

    if exists (select 1 from public.orders o where o.bill_id = p_billid) then
      raise exception 'BILL_ONLINE' using errcode = 'P0001', detail = p_billid::text;
    end if;

    if exists (select 1 from public.bill_payments p where p.billid = p_billid)
       or coalesce(v_bill.store_credit_used, 0) <> 0
       or coalesce(v_bill.exchange_credit_used, 0) <> 0
       or coalesce(v_bill.exchange_cash_refund, 0) <> 0 then
      raise exception 'BILL_HOLDS_MONEY' using errcode = 'P0001', detail = p_billid::text;
    end if;

    -- Stock, as bill_cancel. A draft has no exchanges (only finished bills are exchanged), so the
    -- exchanged part is always nothing here; it stays so the two functions read the same.
    v_has_moves := exists (select 1 from public.bill_stock_moves m where m.billid = p_billid);
    v_restock := v_has_moves or coalesce(v_bill.stock_reduced, true);

    if v_restock then
      for v_variant, v_qty in
        with taken as (
          select m.variantid, -sum(m.delta) as qty
            from public.bill_stock_moves m
           where v_has_moves and m.billid = p_billid
           group by m.variantid
          union all
          select bi.variantid, sum(bi.quantity)
            from public.bill_items bi
           where not v_has_moves and bi.billid = p_billid and bi.variantid is not null
           group by bi.variantid
        ), exchanged as (
          select bi.variantid, sum(e.quantity) as qty
            from public.exchanges e
            join public.bill_items bi on bi.bill_item_id = e.original_bill_item_id
           where bi.billid = p_billid and bi.variantid is not null
           group by bi.variantid
        )
        select t.variantid, greatest(0, t.qty - coalesce(x.qty, 0))
          from taken t left join exchanged x using (variantid)
         order by t.variantid
      loop
        continue when v_qty <= 0;
        -- Rows come in variantid order, so the row locks taken here never cross a cancel's.
        v_after := public._stock_apply(v_variant, v_qty);
        insert into public.bill_stock_moves (billid, variantid, delta, stock_after, reason, idempotency_key)
        values (p_billid, v_variant, v_qty, v_after, 'bill_delete_draft', v_move_key);
        v_stock := v_stock || jsonb_build_object('variantid', v_variant, 'qty', v_qty);
      end loop;
    end if;

    if v_restock and v_bill.stock_reduced is distinct from false then
      for v_manual, v_qty in
        select l.code, sum(l.qty)
          from (select bi.product_code as code, bi.quantity as qty
                  from public.bill_items bi
                 where bi.billid = p_billid and bi.variantid is null and bi.product_code is not null
                union all
                select bi.product_code, -e.quantity
                  from public.exchanges e
                  join public.bill_items bi on bi.bill_item_id = e.original_bill_item_id
                 where bi.billid = p_billid and bi.variantid is null and bi.product_code is not null) l
         group by l.code
         order by l.code
      loop
        continue when v_qty <= 0;
        v_after := public._manual_stock_apply(v_manual, v_qty);
        -- Null: the line's code is not a manual item, so nothing moved.
        continue when v_after is null;
        v_stock := v_stock || jsonb_build_object('manual_item_id', v_manual, 'qty', v_qty);
      end loop;
    end if;

    update public.exchanges set new_billid = null where new_billid = p_billid;
    get diagnostics v_exchanges_released = row_count;

    update public.vouchers
       set redeemed = false, redeemed_at = null, redeemed_billid = null
     where redeemed_billid = p_billid;
    v_voucher_released := found;

    delete from public.discount_usage where billid = p_billid;
    delete from public.bill_items where billid = p_billid;
    delete from public.bill_salespersons where billid = p_billid;
    delete from public.bills where billid = p_billid;

    return jsonb_build_object(
      'billid', p_billid,
      'bill_number', v_bill.bill_number,
      'stock', v_stock,
      'exchanges_released', v_exchanges_released,
      'voucher_released', v_voucher_released);
  exception
    when data_exception or integrity_constraint_violation then
      get stacked diagnostics v_sqlstate = returned_sqlstate, v_message = message_text;
      raise exception 'BILL_BAD_PAYLOAD' using errcode = 'P0001',
        detail = format('%s: %s', v_sqlstate, v_message);
  end;
end;
$$;

revoke all on function public.bill_delete_draft(int) from public, anon;
grant execute on function public.bill_delete_draft(int) to authenticated, service_role;
