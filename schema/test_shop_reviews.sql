-- Tests for migration_shop_reviews.sql. Everything rolls back.
-- Run locally: scripts/test-db.sh up, then scripts/test-db.sh sql schema/migration_shop_reviews.sql
-- schema/test_shop_reviews.sql. The harness has no storage schema, so the last block stubs the
-- two storage tables and re-runs the migration to load the bucket and its policies.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_sub, true),
         set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;

-- Fixtures: one product, one admin, one review of each status, one Google review.
begin;
insert into public.products (productid, name, purchaseprice, retailprice) values ('BC2599', 'x', 500, 1000);
alter table public.profiles disable trigger user;
-- Live profiles.is_active defaults to false, and is_admin() refuses inactive admins.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000000a', 'a@x.test');
insert into public.profiles (id, email, role, is_active) values ('00000000-0000-4000-8000-00000000000a', 'a@x.test', 'admin', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;
insert into public.shop_reviews (id, source, reviewer_name, city, rating, body, review_date, product_id,
                                 consent_confirmed, status)
values ('00000000-0000-4000-8000-000000000001', 'customer', 'Priya S.', 'Delhi', 5, 'Lovely', '2026-12-01', 'BC2599', true, 'published'),
       ('00000000-0000-4000-8000-000000000002', 'customer', 'Draft D.', null, 4, 'Draft', '2026-12-02', null, true, 'draft'),
       ('00000000-0000-4000-8000-000000000003', 'customer', 'Hidden H.', null, 3, 'Hidden', '2026-12-03', null, true, 'hidden');
insert into public.shop_reviews (id, source, reviewer_name, body, review_date, google_review_url, status)
values ('00000000-0000-4000-8000-000000000004', 'google', 'Ravi K.', 'Great shop', '2026-11-20',
        'https://maps.google.com/x', 'published');

-- The view shows display columns only.
do $$
declare
  cols text[];
begin
  select array_agg(column_name::text order by ordinal_position) into cols
    from information_schema.columns where table_schema = 'public' and table_name = 'shop_reviews_public';
  assert cols = array['id', 'source', 'reviewer_name', 'city', 'rating', 'body', 'occasion', 'review_date',
                      'photo_paths', 'product_id', 'google_review_url'], format('view columns: %s', cols);
end $$;

-- anon: published rows through the view, nothing on the table.
set local role anon;
do $$
declare
  n int;
begin
  select count(*) into n from public.shop_reviews_public;
  assert n = 2, format('anon view rows: %s', n);
  begin
    perform 1 from public.shop_reviews;
    assert false, 'anon read shop_reviews';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.shop_reviews (source, reviewer_name, body, review_date) values ('google', 'a', 'b', '2026-12-01');
    assert false, 'anon inserted';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.shop_reviews set body = 'x';
    assert false, 'anon updated';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- A signed-in customer: same view, and the table policies hide and refuse everything.
select pg_temp.as_user('00000000-0000-4000-8000-00000000000c');
set local role authenticated;
do $$
declare
  n int;
begin
  select count(*) into n from public.shop_reviews_public;
  assert n = 2, format('customer view rows: %s', n);
  select count(*) into n from public.shop_reviews;
  assert n = 0, format('customer table rows: %s', n);
  begin
    insert into public.shop_reviews (source, reviewer_name, body, review_date) values ('google', 'a', 'b', '2026-12-01');
    assert false, 'customer inserted';
  exception when insufficient_privilege then null;
  end;
  update public.shop_reviews set body = 'x';
  get diagnostics n = row_count;
  assert n = 0, format('customer updated %s', n);
  delete from public.shop_reviews;
  get diagnostics n = row_count;
  assert n = 0, format('customer deleted %s', n);
end $$;
reset role;

-- Admin: full CRUD, created_by and updated_at filled in.
select pg_temp.as_user('00000000-0000-4000-8000-00000000000a');
set local role authenticated;
do $$
declare
  n int;
  r public.shop_reviews;
begin
  select count(*) into n from public.shop_reviews;
  assert n = 4, format('admin table rows: %s', n);
  insert into public.shop_reviews (id, source, reviewer_name, body, review_date)
  values ('00000000-0000-4000-8000-000000000005', 'customer', 'New N.', 'Nice', '2026-12-10') returning * into r;
  assert r.created_by = '00000000-0000-4000-8000-00000000000a' and r.status = 'draft'
     and not r.consent_confirmed and r.photo_paths = '{}', format('admin insert: %s', r);
  update public.shop_reviews set consent_confirmed = true, status = 'published', updated_at = '2000-01-01'
   where id = r.id returning * into r;
  assert r.updated_at > '2000-01-01', format('updated_at not set: %s', r.updated_at);
  select count(*) into n from public.shop_reviews_public;
  assert n = 3, format('view after publish: %s', n);
  delete from public.shop_reviews where id = r.id;
  get diagnostics n = row_count;
  assert n = 1, format('admin deleted %s', n);
end $$;

-- Consent: a customer review cannot be published without it; a Google review can.
do $$
begin
  begin
    insert into public.shop_reviews (source, reviewer_name, body, review_date, status)
    values ('customer', 'No C.', 'x', '2026-12-01', 'published');
    assert false, 'customer review published without consent';
  exception when check_violation then null;
  end;
  begin
    update public.shop_reviews set consent_confirmed = false where id = '00000000-0000-4000-8000-000000000001';
    assert false, 'consent withdrawn on a published customer review';
  exception when check_violation then null;
  end;
  insert into public.shop_reviews (source, reviewer_name, body, review_date, status)
  values ('google', 'G.', 'x', '2026-12-01', 'published');
  -- Blank names, blank bodies and out-of-range ratings are refused.
  begin
    insert into public.shop_reviews (source, reviewer_name, body, review_date) values ('google', '  ', 'x', '2026-12-01');
    assert false, 'blank reviewer_name';
  exception when check_violation then null;
  end;
  begin
    insert into public.shop_reviews (source, reviewer_name, body, review_date) values ('google', 'a', ' ', '2026-12-01');
    assert false, 'blank body';
  exception when check_violation then null;
  end;
  begin
    insert into public.shop_reviews (source, reviewer_name, body, review_date, rating) values ('google', 'a', 'b', '2026-12-01', 6);
    assert false, 'rating 6';
  exception when check_violation then null;
  end;
end $$;
reset role;

-- Deleting a product keeps its reviews, unlinked. Live adds a mockups row for each new product.
delete from public.mockups where productid = 'BC2599';
delete from public.products where productid = 'BC2599';
do $$
begin
  assert (select product_id from public.shop_reviews where id = '00000000-0000-4000-8000-000000000001') is null,
    'product_id not cleared';
end $$;
rollback;

-- Storage: a minimal stand-in for Supabase's two tables, then the migration again (also proves it
-- re-runs cleanly).
begin;
create schema storage;
grant usage on schema storage to anon, authenticated;
create table storage.buckets (id text primary key, name text not null, public boolean default false,
                              file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text,
                              owner uuid);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated;
\ir migration_shop_reviews.sql
alter table public.profiles disable trigger user;
-- Live profiles.is_active defaults to false, and is_admin() refuses inactive admins.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000000a', 'a@x.test');
insert into public.profiles (id, email, role, is_active) values ('00000000-0000-4000-8000-00000000000a', 'a@x.test', 'admin', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;
insert into storage.objects (bucket_id, name) values ('other', 'keep.webp');

do $$
begin
  assert (select row(public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'review-photos')
         = '(t,2097152,"{image/webp,image/jpeg,image/png}")', 'bucket settings';
end $$;

select pg_temp.as_user('00000000-0000-4000-8000-00000000000a');
set local role authenticated;
do $$
declare
  n int;
begin
  insert into storage.objects (bucket_id, name) values ('review-photos', 'r1/a.webp');
  update storage.objects set name = 'r1/b.webp' where bucket_id = 'review-photos';
  select count(*) into n from storage.objects;
  assert n = 1, format('admin sees %s objects (only review-photos)', n);
  begin
    insert into storage.objects (bucket_id, name) values ('other', 'x.webp');
    assert false, 'admin wrote outside review-photos';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-00000000000c');
set local role authenticated;
do $$
declare
  n int;
begin
  begin
    insert into storage.objects (bucket_id, name) values ('review-photos', 'c.webp');
    assert false, 'customer uploaded a review photo';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from storage.objects;
  assert n = 0, format('customer lists %s objects', n);
  delete from storage.objects where bucket_id = 'review-photos';
  get diagnostics n = row_count;
  assert n = 0, format('customer deleted %s', n);
end $$;
reset role;

set local role anon;
do $$
begin
  begin
    insert into storage.objects (bucket_id, name) values ('review-photos', 'anon.webp');
    assert false, 'anon uploaded a review photo';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-00000000000a');
set local role authenticated;
do $$
declare
  n int;
begin
  delete from storage.objects where bucket_id = 'review-photos';
  get diagnostics n = row_count;
  assert n = 1, format('admin deleted %s', n);
end $$;
reset role;
rollback;

\echo 'test_shop_reviews: all passed'
