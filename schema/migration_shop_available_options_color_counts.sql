-- Shop filter: product counts per colour family, so common colours list first
--
-- The /shop Colour filter lists families in color_families.sort_order and
-- shows only the first few before "View more". On a category page that order
-- can hide the colours most products come in (e.g. Red on Sarees). The client
-- now orders the families by how many products in the current scope have them.
--
-- Adds one key, `color_family_counts` ({family: distinct product count}), to
-- get_shop_available_options. Every existing key keeps its shape and meaning,
-- so callers that ignore the new key are unaffected, and the client keeps the
-- old order when the key is missing (either deploy order is safe).
--
-- Counted per family in SQL, not per code on the client: a code can belong to
-- several families and a product can have several codes of one family, so
-- summing code counts would count such a product more than once. The count
-- uses exactly the colour dimension's filter (every active filter except
-- colour; any variant, no stock filter), so a family is counted iff it is in
-- `color_codes` via one of its codes. Codes with no colours row are not
-- counted; the client cannot show them as an option either.
--
-- Signature, LANGUAGE sql STABLE, SECURITY INVOKER (default) and grants are
-- unchanged: anon still sees only products allowed by its RLS policy on
-- products, and `colors` is already anon-readable. Rollback: re-run
-- schema/migration_shop_available_options_rpc.sql.

create or replace function public.get_shop_available_options(
  p_categories   text[]  default null,
  p_color_codes  text[]  default null,
  p_sizes        text[]  default null,
  p_fabric_codes text[]  default null,
  p_price_min    numeric default null,
  p_price_max    numeric default null
)
returns json
language sql
stable
as $$
  with base as (
    select p.productid, p.categoryid, p.fabric
      from public.products p
     where (p_price_min is null or p.retailprice >= p_price_min)
       and (p_price_max is null or p.retailprice <= p_price_max)
  ),
  variants as (
    select v.productid, v.color, v.size
      from public.productsizecolors v
      join base b on b.productid = v.productid
  ),
  -- Variants the colour dimension sees: every filter except colour.
  color_variants as (
    select v.productid, v.color
      from variants v
      join base b on b.productid = v.productid
     where v.color is not null
       and (p_categories is null or b.categoryid = any (p_categories))
       and (p_fabric_codes is null or b.fabric = any (p_fabric_codes))
       and (p_sizes is null or v.size = any (p_sizes))
  )
  select json_build_object(
    'categories', coalesce((
      select json_agg(distinct b.categoryid)
        from base b
       where b.categoryid is not null
         and (p_fabric_codes is null or b.fabric = any (p_fabric_codes))
         and ((p_color_codes is null and p_sizes is null) or exists (
               select 1 from variants v
                where v.productid = b.productid
                  and (p_color_codes is null or v.color = any (p_color_codes))
                  and (p_sizes is null or v.size = any (p_sizes))))
    ), '[]'::json),
    'fabric_codes', coalesce((
      select json_agg(distinct b.fabric)
        from base b
       where b.fabric is not null
         and (p_categories is null or b.categoryid = any (p_categories))
         and ((p_color_codes is null and p_sizes is null) or exists (
               select 1 from variants v
                where v.productid = b.productid
                  and (p_color_codes is null or v.color = any (p_color_codes))
                  and (p_sizes is null or v.size = any (p_sizes))))
    ), '[]'::json),
    'color_codes', coalesce((
      select json_agg(distinct cv.color) from color_variants cv
    ), '[]'::json),
    'color_family_counts', coalesce((
      select json_object_agg(f.family, f.products)
        from (
          select fam.family, count(distinct cv.productid) as products
            from color_variants cv
            join public.colors c on c.code = cv.color
           cross join lateral unnest(c.families) as fam(family)
           group by fam.family
        ) f
    ), '{}'::json),
    'sizes', coalesce((
      select json_agg(distinct v.size)
        from variants v
        join base b on b.productid = v.productid
       where v.size is not null
         and (p_categories is null or b.categoryid = any (p_categories))
         and (p_fabric_codes is null or b.fabric = any (p_fabric_codes))
         and (p_color_codes is null or v.color = any (p_color_codes))
    ), '[]'::json)
  );
$$;

grant execute on function public.get_shop_available_options(text[], text[], text[], text[], numeric, numeric)
  to anon, authenticated;
