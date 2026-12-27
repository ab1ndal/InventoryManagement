-- Tests for schema/migration_bill_draft_credits.sql. One transaction that always rolls back; the
-- final select returns only pass and fail counts. A failed check also raises a WARNING naming it.
-- Run locally after the list in schema/test_bill_draft_finish.sql,
-- schema/migration_bill_edit_atomic.sql and schema/migration_bill_money_rpc_only.sql. The local
-- database also needs the live API grants on bills and its admin_only policy.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create temp table _dc_checks (label text not null, passed boolean not null) on commit drop;
create function pg_temp.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  insert into _dc_checks values (p_label, coalesce(p_cond, false));
  if p_cond is not true then raise warning 'FAIL: %', p_label; end if;
end $$;
-- Runs p_sql as p_role (null: the owner, as the bill functions run). 'ok' or the error.
create function pg_temp.try(p_role text, p_sql text) returns text language plpgsql as $$
begin
  if p_role is not null then
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', case when p_role = 'authenticated' then 'd4af0000-0000-4000-8000-d00000000001' end,
      'role', p_role)::text, true);
    perform set_config('role', p_role, true);
  end if;
  execute p_sql;
  perform set_config('role', 'none', true);
  return 'ok';
exception when others then
  return case when sqlstate = 'P0001' then sqlerrm else sqlstate end;
end $$;

insert into auth.users (id, email) values ('d4af0000-0000-4000-8000-d00000000001', 'dc-admin@example.test')
  on conflict do nothing;
insert into public.profiles (id, email, role, is_active) values
  ('d4af0000-0000-4000-8000-d00000000001', 'dc-admin@example.test', 'admin', true)
  on conflict (id) do update set role = 'admin', is_active = true;

select pg_temp.ok('admin saves a draft with choices', pg_temp.try('authenticated', $q$
  insert into public.bills (billid, totalamount, paymentstatus, finalized, draft_credits)
  values (-9101, 100, 'draft', false, '{"voucher_id":"V1","store_credit":50}'),
         (-9102, 100, 'draft', false, '{"exchange_ids":[1]}'),
         (-9103, 100, 'draft', false, null) $q$) = 'ok');
select pg_temp.ok('choices are kept as sent',
  (select draft_credits from public.bills where billid = -9101) = '{"voucher_id":"V1","store_credit":50}'::jsonb);
select pg_temp.ok('admin changes the choices', pg_temp.try('authenticated',
  $q$ update public.bills set draft_credits = '{"voucher_code":"V2"}' where billid = -9101 $q$) = 'ok');
select pg_temp.ok('the change is kept',
  (select draft_credits from public.bills where billid = -9101) = '{"voucher_code":"V2"}'::jsonb);
select pg_temp.ok('admin clears the choices', pg_temp.try('authenticated',
  $q$ update public.bills set draft_credits = null where billid = -9101 $q$) = 'ok');
select pg_temp.ok('admin clears the choices: after',
  (select draft_credits is null from public.bills where billid = -9101));
select pg_temp.ok('an edit of other columns keeps them', pg_temp.try('authenticated',
  $q$ update public.bills set notes = 'x' where billid = -9102 $q$) = 'ok');
select pg_temp.ok('an edit of other columns keeps them: after',
  (select draft_credits is not null from public.bills where billid = -9102));
select pg_temp.ok('no credit was taken by remembering it',
  (select store_credit_used = 0 and exchange_credit_used = 0 from public.bills where billid = -9102));
select pg_temp.ok('a draft still cannot take credit directly', pg_temp.try('authenticated',
  $q$ update public.bills set store_credit_used = 5 where billid = -9102 $q$) = 'BILL_MONEY_DIRECT');
select pg_temp.ok('anon cannot see or change them', pg_temp.try('anon',
  $q$ do $d$ begin
        update public.bills set draft_credits = null where billid = -9102;
        if found then raise exception 'changed'; end if;
      end $d$ $q$) in ('ok', '42501'));
select pg_temp.ok('anon cannot see or change them: after',
  (select draft_credits is not null from public.bills where billid = -9102));
select pg_temp.ok('only an object is allowed', pg_temp.try('authenticated',
  $q$ update public.bills set draft_credits = '[1]' where billid = -9102 $q$) = '23514');
select pg_temp.ok('leaving draft clears them', pg_temp.try(null,
  $q$ update public.bills set paymentstatus = 'finalized', finalized = true, payment_amount = 100, net_amount = 100 where billid = -9102 $q$) = 'ok');
select pg_temp.ok('leaving draft clears them: after',
  (select draft_credits is null from public.bills where billid = -9102));
select pg_temp.ok('a bill that is not a draft never holds them', pg_temp.try(null,
  $q$ update public.bills set draft_credits = '{"voucher_id":"V1"}' where billid = -9102 $q$) = 'ok');
select pg_temp.ok('a bill that is not a draft never holds them: after',
  (select draft_credits is null from public.bills where billid = -9102));

select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from _dc_checks;
rollback;
