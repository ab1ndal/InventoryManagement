-- Automatic refunds (late payment, duplicate payment, R4 mismatch) become durable order_jobs,
-- retried by run-jobs until Cashfree accepts them, instead of one inline Cashfree call whose
-- failure was only logged.
--
-- order_jobs.data jsonb: job input. An auto_refund job carries
--   {order_ref, cf_payment_id, amount, reason}; an auto_refund_alert job carries what the shop email says.
--
-- online_auto_refund_owed(p_order_ref, p_refund_id, p_cf_payment_id, p_amount, p_reason) returns boolean
--   Records an owed automatic refund as job kind 'auto_refund', ref_id = the base refund id
--   AUTO-<ref>-<cf_payment_id> (one per payment). Idempotent: true only when this call created it
--   (then also an 'auto_refund_owed' order event).
-- online_auto_refund_alert(p_order_id, p_key, p_data) returns boolean
--   Queues one shop email (kind 'auto_refund_alert', ref_id = p_key). The same key never queues twice.
-- online_auto_refund_recheck(p_order_ref, p_refund_id) returns boolean
--   A Cashfree status webhook said this AUTO- refund (base id or a -R<n> reissue) is cancelled,
--   rejected or failed: run its auto_refund job again. done/failed → pending now; running → flagged
--   so online_job_finish requeues it instead of marking it done (the running pass may have read
--   Cashfree before the cancel). pending → nothing to do.
-- online_auto_refund_settle(p_job_id, p_settlement jsonb) returns boolean
--   Stores how an auto_refund job ended as data.settlement ({by: ours|cashfree|staff, final,
--   note, refunds[]} plus at); by = cashfree keeps Cashfree's own refund ids and refund_type.
--   true (and an 'auto_refund_settled' order event) when the settlement changed, ignoring 'at'.
-- online_auto_refund_open(p_min_age interval) returns setof order_jobs
--   done auto_refund jobs created more than p_min_age ago whose settlement is missing or not
--   final: the daily run-jobs refund_check re-reads them from Cashfree.
-- online_job_finish: as before, except an auto_refund job is never parked as 'failed' (owed money
--   keeps retrying, backoff capped at 60 min; the handler emails the shop after 3 failed tries) and
--   a flagged auto_refund job goes back to pending instead of done.

alter table public.order_jobs add column if not exists data jsonb not null default '{}'::jsonb;

create or replace function public.online_auto_refund_owed(
  p_order_ref text, p_refund_id text, p_cf_payment_id text, p_amount numeric, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_job uuid;
begin
  if coalesce(p_refund_id, '') !~ '^AUTO-[A-Za-z0-9_-]{1,35}$' then
    raise exception 'online_auto_refund_owed: bad refund id %', p_refund_id;
  end if;
  if coalesce(p_cf_payment_id, '') = '' then
    raise exception 'online_auto_refund_owed: cf_payment_id is required';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'online_auto_refund_owed: amount must be positive, got %', p_amount;
  end if;
  select * into o from public.orders where order_ref = p_order_ref;
  if not found then raise exception 'order % not found', p_order_ref; end if;
  insert into public.order_jobs (order_id, kind, ref_id, data)
  values (o.id, 'auto_refund', p_refund_id, jsonb_build_object(
    'order_ref', o.order_ref, 'cf_payment_id', p_cf_payment_id, 'amount', round(p_amount, 2), 'reason', p_reason))
  on conflict (order_id, kind, ref_id) do nothing
  returning id into v_job;
  if v_job is null then return false; end if;
  perform public._online_event(o.id, 'auto_refund_owed', o.status, o.status, null, jsonb_build_object(
    'refund_id', p_refund_id, 'cf_payment_id', p_cf_payment_id, 'amount', round(p_amount, 2), 'reason', p_reason));
  return true;
end;
$$;

create or replace function public.online_auto_refund_alert(p_order_id uuid, p_key text, p_data jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job uuid;
begin
  if coalesce(p_key, '') = '' then raise exception 'online_auto_refund_alert: key is required'; end if;
  insert into public.order_jobs (order_id, kind, ref_id, data)
  values (p_order_id, 'auto_refund_alert', p_key, coalesce(p_data, '{}'::jsonb))
  on conflict (order_id, kind, ref_id) do nothing
  returning id into v_job;
  if v_job is null then return false; end if;
  perform public._online_event(p_order_id, 'auto_refund_alert', null, null, null,
    jsonb_build_object('key', p_key) || coalesce(p_data, '{}'::jsonb));
  return true;
end;
$$;

create or replace function public.online_auto_refund_recheck(p_order_ref text, p_refund_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  j public.order_jobs;
begin
  select * into o from public.orders where order_ref = p_order_ref;
  if not found then raise exception 'order % not found', p_order_ref; end if;
  -- Reissue ids are left(base, 37) || '-R<n>' (supabase/functions/_shared/jobs/auto_refund.ts).
  select * into j from public.order_jobs
   where order_id = o.id and kind = 'auto_refund'
     and (ref_id = p_refund_id
          or (p_refund_id ~ '-R[0-9]$' and left(ref_id, 37) = left(p_refund_id, length(p_refund_id) - 3)))
   for update;
  if not found then return false; end if;
  if j.status in ('done', 'failed') then
    update public.order_jobs set status = 'pending', run_after = now(), attempts = 0, locked_until = null,
           updated_at = now()
     where id = j.id;
  elsif j.status = 'running' then
    update public.order_jobs set data = data || '{"recheck": true}'::jsonb, updated_at = now() where id = j.id;
  end if;
  return true;
end;
$$;

create or replace function public.online_job_finish(p_job_id uuid, p_ok boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  j public.order_jobs;
begin
  select * into j from public.order_jobs where id = p_job_id for update;
  if not found then raise exception 'job % not found', p_job_id; end if;
  if p_ok and j.kind = 'auto_refund' and j.data ? 'recheck' then
    update public.order_jobs set status = 'pending', data = data - 'recheck', last_error = null,
           locked_until = null, run_after = now(), updated_at = now()
     where id = j.id;
  elsif p_ok then
    update public.order_jobs set status = 'done', last_error = null, locked_until = null, updated_at = now()
     where id = j.id;
  elsif j.attempts >= 10 and j.kind <> 'auto_refund' then
    update public.order_jobs set status = 'failed', last_error = p_error, locked_until = null, updated_at = now()
     where id = j.id;
    update public.orders set problem = 'Job ' || j.kind || ' failed: ' || coalesce(p_error, 'unknown error'),
           updated_at = now()
     where id = j.order_id;
    perform public._online_event(j.order_id, 'job_failed', null, null, null,
      jsonb_build_object('job_id', j.id, 'kind', j.kind, 'error', p_error));
  else
    update public.order_jobs set status = 'pending', last_error = p_error, locked_until = null,
           run_after = now() + least(power(2, least(j.attempts, 10)), 60) * interval '1 minute', updated_at = now()
     where id = j.id;
  end if;
end;
$$;

create or replace function public.online_auto_refund_settle(p_job_id uuid, p_settlement jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  j public.order_jobs;
begin
  if jsonb_typeof(p_settlement) is distinct from 'object'
     or coalesce(p_settlement->>'by', '') not in ('ours', 'cashfree', 'staff')
     or jsonb_typeof(p_settlement->'final') is distinct from 'boolean' then
    raise exception 'online_auto_refund_settle: bad settlement %', p_settlement;
  end if;
  select * into j from public.order_jobs where id = p_job_id and kind = 'auto_refund' for update;
  if not found then raise exception 'auto_refund job % not found', p_job_id; end if;
  if (j.data->'settlement') - 'at' is not distinct from p_settlement - 'at' then return false; end if;
  update public.order_jobs
     set data = data || jsonb_build_object('settlement', (p_settlement - 'at') || jsonb_build_object('at', now())),
         updated_at = now()
   where id = j.id;
  perform public._online_event(j.order_id, 'auto_refund_settled', null, null, null,
    jsonb_build_object('refund_id', j.ref_id) || (p_settlement - 'at'));
  return true;
end;
$$;

create or replace function public.online_auto_refund_open(p_min_age interval)
returns setof public.order_jobs
language sql
stable
security definer
set search_path = public
as $$
  select * from public.order_jobs
   where kind = 'auto_refund' and status = 'done' and created_at < now() - p_min_age
     and coalesce((data->'settlement'->>'final')::boolean, false) = false
   order by created_at
   limit 100;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.online_auto_refund_owed(text, text, text, numeric, text)',
    'public.online_auto_refund_alert(uuid, text, jsonb)',
    'public.online_auto_refund_recheck(text, text)',
    'public.online_auto_refund_settle(uuid, jsonb)',
    'public.online_auto_refund_open(interval)',
    'public.online_job_finish(uuid, boolean, text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
