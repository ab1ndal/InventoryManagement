-- Tests for schema/migration_auto_refund_retry.sql. Each test is `begin; do $$ ... $$; rollback;`.
-- Run locally:
--   scripts/test-db.sh up
--   scripts/test-db.sh sql schema/migration_atomic_shared_writes.sql schema/migration_online_orders.sql \
--     schema/migration_auto_refund_retry.sql schema/test_auto_refund_retry.sql
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function pg_temp.mk_order() returns uuid language sql as $$
  insert into public.orders (order_ref, contact_name, contact_phone, address, subtotal, gateway_amount, status)
  values ('WEB-T' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), 'T', '+919999999999', '{}', 100, 100, 'expired')
  returning id;
$$;

-- owed: one job per refund id, with its data; event only on the first call; bad input refused
begin;
do $$
declare
  o uuid := pg_temp.mk_order();
  r text := (select order_ref from public.orders where id = o);
  j public.order_jobs;
begin
  assert public.online_auto_refund_owed(r, 'AUTO-' || r, 'pay-1', 100.004, 'holds_unavailable') = true;
  assert public.online_auto_refund_owed(r, 'AUTO-' || r, 'pay-1', 100, 'holds_unavailable') = false;
  select * into j from public.order_jobs where order_id = o and kind = 'auto_refund';
  assert j.ref_id = 'AUTO-' || r and j.status = 'pending';
  assert j.data = jsonb_build_object('order_ref', r, 'cf_payment_id', 'pay-1', 'amount', 100.00, 'reason', 'holds_unavailable'),
    j.data::text;
  assert (select count(*) from public.order_events where order_id = o and kind = 'auto_refund_owed') = 1;
  begin
    perform public.online_auto_refund_owed(r, 'RF-x', 'pay-1', 100, 'x');
    assert false, 'non-AUTO id accepted';
  exception when raise_exception then null;
  end;
  begin
    perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-2', 'pay-2', 0, 'x');
    assert false, 'zero amount accepted';
  exception when raise_exception then null;
  end;
  -- claim returns the data column
  assert (select data ->> 'cf_payment_id' from public.online_jobs_claim(10, '2 minutes') where order_id = o) = 'pay-1';
end $$;
rollback;

-- auto_refund never parks as failed; other kinds still do after 10 attempts
begin;
do $$
declare
  o uuid := pg_temp.mk_order();
  r text := (select order_ref from public.orders where id = o);
  ja uuid;
  je uuid;
begin
  perform public.online_auto_refund_owed(r, 'AUTO-' || r, 'pay-1', 100, 'x');
  select id into ja from public.order_jobs where order_id = o and kind = 'auto_refund';
  insert into public.order_jobs (order_id, kind) values (o, 'email_shop') returning id into je;
  update public.order_jobs set attempts = 25, status = 'running' where id in (ja, je);
  perform public.online_job_finish(ja, false, 'cashfree down');
  perform public.online_job_finish(je, false, 'smtp down');
  assert (select status from public.order_jobs where id = ja) = 'pending';
  assert (select run_after from public.order_jobs where id = ja) between now() + interval '59 minutes' and now() + interval '61 minutes';
  assert (select status from public.order_jobs where id = je) = 'failed';
end $$;
rollback;

-- recheck: done → pending now; running → flagged, finish(ok) requeues once; -R<n> ids map to the base job
begin;
do $$
declare
  o uuid := pg_temp.mk_order();
  r text := (select order_ref from public.orders where id = o);
  ja uuid;
begin
  perform public.online_auto_refund_owed(r, 'AUTO-' || r, 'pay-1', 100, 'x');
  select id into ja from public.order_jobs where order_id = o and kind = 'auto_refund';
  update public.order_jobs set status = 'done', attempts = 4, run_after = now() + interval '1 day' where id = ja;
  assert public.online_auto_refund_recheck(r, 'AUTO-' || r || '-R1') = true;
  assert (select status = 'pending' and attempts = 0 and run_after <= now() from public.order_jobs where id = ja);
  assert public.online_auto_refund_recheck(r, 'AUTO-OTHER') = false;

  update public.order_jobs set status = 'running' where id = ja;
  assert public.online_auto_refund_recheck(r, 'AUTO-' || r) = true;
  perform public.online_job_finish(ja, true, null);
  assert (select status = 'pending' and not data ? 'recheck' from public.order_jobs where id = ja);
  update public.order_jobs set status = 'running' where id = ja;
  perform public.online_job_finish(ja, true, null);
  assert (select status from public.order_jobs where id = ja) = 'done';
end $$;
rollback;

-- alert: once per key, with an event
begin;
do $$
declare
  o uuid := pg_temp.mk_order();
begin
  assert public.online_auto_refund_alert(o, 'AUTO-X:failing', '{"alert":"refund_failing"}') = true;
  assert public.online_auto_refund_alert(o, 'AUTO-X:failing', '{"alert":"refund_failing"}') = false;
  assert (select count(*) from public.order_jobs where order_id = o and kind = 'auto_refund_alert') = 1;
  assert (select count(*) from public.order_events where order_id = o and kind = 'auto_refund_alert') = 1;
end $$;
rollback;

-- settle: stored with 'at', event only when it changes, bad input refused, auto_refund jobs only
begin;
do $$
declare
  o uuid := pg_temp.mk_order();
  r text := (select order_ref from public.orders where id = o);
  ja uuid;
  st jsonb := '{"by":"cashfree","final":false,"note":"n","refunds":[{"refund_id":"cf-1","refund_type":"PAYMENT_AUTO_REFUND","status":"PENDING","amount":100}]}';
begin
  perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-pay-1', 'pay-1', 100, 'x');
  select id into ja from public.order_jobs where order_id = o and kind = 'auto_refund';
  assert public.online_auto_refund_settle(ja, st) = true;
  assert public.online_auto_refund_settle(ja, st) = false, 'same settlement again is not a change';
  assert (select (data->'settlement') - 'at'::text from public.order_jobs where id = ja) = st;
  assert (select data->'settlement' ? 'at' from public.order_jobs where id = ja);
  assert (select data->>'cf_payment_id' from public.order_jobs where id = ja) = 'pay-1', 'job input kept';
  assert public.online_auto_refund_settle(ja, jsonb_set(st, '{final}', 'true')) = true;
  assert (select count(*) from public.order_events where order_id = o and kind = 'auto_refund_settled') = 2;
  begin
    perform public.online_auto_refund_settle(ja, '{"by":"someone","final":true}');
    assert false, 'bad by accepted';
  exception when raise_exception then null;
  end;
  begin
    perform public.online_auto_refund_settle(ja, '{"by":"ours"}');
    assert false, 'missing final accepted';
  exception when raise_exception then null;
  end;
  perform public.online_auto_refund_alert(o, 'AUTO-X:stuck', '{}');
  begin
    perform public.online_auto_refund_settle((select id from public.order_jobs where order_id = o and kind = 'auto_refund_alert'),
      '{"by":"ours","final":true}');
    assert false, 'alert job settled';
  exception when raise_exception then null;
  end;
end $$;
rollback;

-- open: done auto_refund jobs older than the age whose settlement is missing or not final
begin;
do $$
declare
  o uuid := pg_temp.mk_order();
  r text := (select order_ref from public.orders where id = o);
  ids uuid[];
begin
  perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-p1', 'p1', 100, 'x'); -- done, unsettled, old → open
  perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-p2', 'p2', 100, 'x'); -- done, final, old
  perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-p3', 'p3', 100, 'x'); -- done, not final, old → open
  perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-p4', 'p4', 100, 'x'); -- pending, old
  perform public.online_auto_refund_owed(r, 'AUTO-' || r || '-p5', 'p5', 100, 'x'); -- done, unsettled, fresh
  update public.order_jobs set status = 'done', created_at = now() - interval '25 hours'
   where order_id = o and kind = 'auto_refund' and ref_id not like '%-p4' and ref_id not like '%-p5';
  update public.order_jobs set created_at = now() - interval '25 hours' where order_id = o and ref_id like '%-p4';
  update public.order_jobs set status = 'done' where order_id = o and ref_id like '%-p5';
  perform public.online_auto_refund_settle((select id from public.order_jobs where order_id = o and ref_id like '%-p2'),
    '{"by":"ours","final":true}');
  perform public.online_auto_refund_settle((select id from public.order_jobs where order_id = o and ref_id like '%-p3'),
    '{"by":"cashfree","final":false}');
  select array_agg(id) into ids from public.online_auto_refund_open(interval '24 hours') where order_id = o;
  assert (select array_agg(ref_id order by ref_id) from public.order_jobs where id = any(ids))
       = array['AUTO-' || r || '-p1', 'AUTO-' || r || '-p3'], (select array_agg(ref_id) from public.order_jobs where id = any(ids))::text;
end $$;
rollback;

-- grants: service role only
do $$
begin
  assert not has_function_privilege('anon', 'public.online_auto_refund_owed(text, text, text, numeric, text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.online_auto_refund_recheck(text, text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.online_auto_refund_alert(uuid, text, jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'public.online_auto_refund_settle(uuid, jsonb)', 'execute');
  assert not has_function_privilege('anon', 'public.online_auto_refund_open(interval)', 'execute');
  assert has_function_privilege('service_role', 'public.online_auto_refund_settle(uuid, jsonb)', 'execute');
  assert has_function_privilege('service_role', 'public.online_job_finish(uuid, boolean, text)', 'execute');
end $$;

select 'test_auto_refund_retry: all passed' as result;
