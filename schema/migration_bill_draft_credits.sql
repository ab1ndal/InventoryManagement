-- A draft bill remembers the voucher, store credit and exchange staff chose for it (2026-12-26).
--
-- Save Draft could not keep these: vouchers and exchanges name the bill they were spent on, and
-- bills_money_via_rpc refuses credit columns on a draft, rightly, because a draft spends nothing.
-- So staff had to enter them again to finish the bill, and one forgotten step changed the total.
--
-- bills.draft_credits holds only what staff CHOSE. Nothing is spent, reserved or taken: bill_save
-- still does that when the draft is finished, with the same checks. The bill screen reads it when
-- it opens a draft, checks each choice is still possible, and says so when one is not.
--   { voucher_id, voucher_code (typed, not applied), store_credit (an amount staff changed),
--     exchange_ids, straight_swap, leftover_mode }
--
-- It has a meaning only while the bill is a draft, so the trigger clears it when the bill leaves
-- draft and the check refuses it on any other bill.
--
-- Rejected: columns with foreign keys to vouchers and exchanges. They would look like a claim on
-- the voucher, and would block deleting an exchange because some old draft mentions it.
--
-- Run before the app version that uses it goes live. Safe with the older app: it never names the
-- column. Undo: drop the trigger, the function and the column.

begin;
set local lock_timeout = '3s';

alter table public.bills add column if not exists draft_credits jsonb;

create or replace function public._bills_clear_draft_credits()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.paymentstatus is distinct from 'draft' then
    new.draft_credits := null;
  end if;
  return new;
end;
$$;
revoke all on function public._bills_clear_draft_credits() from public, anon, authenticated;

drop trigger if exists trg_bills_clear_draft_credits on public.bills;
create trigger trg_bills_clear_draft_credits
  before update on public.bills
  for each row when (old.draft_credits is not null or new.draft_credits is not null)
  execute function public._bills_clear_draft_credits();

alter table public.bills drop constraint if exists bills_draft_credits_check;
alter table public.bills add constraint bills_draft_credits_check
  check (draft_credits is null
         or (jsonb_typeof(draft_credits) = 'object' and paymentstatus is not distinct from 'draft'));

commit;

notify pgrst, 'reload schema';
