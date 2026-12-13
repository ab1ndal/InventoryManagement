-- Shop reviews (2026-12-12): reviews the shop shows on the storefront, entered by an admin.
-- A review is either a customer's own words (source 'customer', shown only with their consent)
-- or a copy of a public Google review (source 'google', already public, linked back to Google).
--
-- shop_reviews: admin only. It holds who entered a review and whether the customer agreed to
--   be shown, which customers must not see, so the storefront never reads it directly.
-- shop_reviews_public: the published reviews, display columns only. Like products_admin and
--   mockups_view (migration_cost_admin_views.sql) it runs as its owner, so anon can read it
--   without any grant on the table.
-- review-photos bucket: public, so the storefront shows photos by public URL. Only admins
--   write. A public bucket serves files by URL without any storage.objects policy, so select is
--   admin only: that stops customers listing every file through the storage API.

create table if not exists public.shop_reviews (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('customer', 'google')),
  reviewer_name text not null check (btrim(reviewer_name) <> ''),
  city text,
  rating smallint check (rating between 1 and 5),
  body text not null check (btrim(body) <> ''),
  occasion text,
  review_date date not null,
  -- Object paths inside the review-photos bucket.
  photo_paths text[] not null default '{}',
  product_id text references public.products(productid) on delete set null,
  google_review_url text,
  consent_confirmed boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published', 'hidden')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A customer's words go public only with their consent. Google reviews are already public.
  constraint shop_reviews_customer_consent
    check (not (status = 'published' and source = 'customer') or consent_confirmed)
);
create index if not exists shop_reviews_status_date_idx on public.shop_reviews (status, review_date desc);
create index if not exists shop_reviews_product_id_idx on public.shop_reviews (product_id);

create or replace function public.shop_reviews_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists shop_reviews_set_updated_at on public.shop_reviews;
create trigger shop_reviews_set_updated_at before update on public.shop_reviews
  for each row execute function public.shop_reviews_set_updated_at();

alter table public.shop_reviews enable row level security;
revoke all on table public.shop_reviews from public, anon, authenticated;
-- Admins and customers share the authenticated role; the policies below let only admins in.
grant select, insert, update, delete on table public.shop_reviews to authenticated;
grant all on table public.shop_reviews to service_role;

drop policy if exists shop_reviews_admin_select on public.shop_reviews;
create policy shop_reviews_admin_select on public.shop_reviews
  for select to authenticated using (public.is_admin());
drop policy if exists shop_reviews_admin_insert on public.shop_reviews;
create policy shop_reviews_admin_insert on public.shop_reviews
  for insert to authenticated with check (public.is_admin());
drop policy if exists shop_reviews_admin_update on public.shop_reviews;
create policy shop_reviews_admin_update on public.shop_reviews
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists shop_reviews_admin_delete on public.shop_reviews;
create policy shop_reviews_admin_delete on public.shop_reviews
  for delete to authenticated using (public.is_admin());

create or replace view public.shop_reviews_public as
  select r.id, r.source, r.reviewer_name, r.city, r.rating, r.body, r.occasion, r.review_date,
         r.photo_paths, r.product_id, r.google_review_url
    from public.shop_reviews r
   where r.status = 'published';

revoke all on public.shop_reviews_public from public, anon, authenticated;
grant select on public.shop_reviews_public to anon, authenticated;

-- Skipped where there is no storage schema (local test harness).
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('review-photos', 'review-photos', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do update
      set public = true,
          file_size_limit = 2097152,
          allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

    drop policy if exists admin_insert_review_photos on storage.objects;
    create policy admin_insert_review_photos on storage.objects
      for insert to authenticated
      with check (bucket_id = 'review-photos' and public.is_admin());
    drop policy if exists admin_select_review_photos on storage.objects;
    create policy admin_select_review_photos on storage.objects
      for select to authenticated
      using (bucket_id = 'review-photos' and public.is_admin());
    drop policy if exists admin_update_review_photos on storage.objects;
    create policy admin_update_review_photos on storage.objects
      for update to authenticated
      using (bucket_id = 'review-photos' and public.is_admin())
      with check (bucket_id = 'review-photos' and public.is_admin());
    drop policy if exists admin_delete_review_photos on storage.objects;
    create policy admin_delete_review_photos on storage.objects
      for delete to authenticated
      using (bucket_id = 'review-photos' and public.is_admin());
  end if;
end $$;
