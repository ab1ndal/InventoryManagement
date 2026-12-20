-- One spelling, "Mehendi Green" (owner's choice, 2026-12-20). migration_color_semantic.sql merged
-- the single word "Mehendi" into "Mehndi" but missed the names that contain it, so the colours
-- list was seeded with both "Mehendi Green" and "Mehndi Green" and staff could pick either
-- (BC26376 and BC26380 were split). "Mehndi", "Light Mehndi" and "Mehndi Blue" are left alone.
-- Renames it everywhere a colour code is stored, then removes the old codes so they cannot be
-- picked again. Past activity_log text is left as written.
-- One DO block, so it applies whole or not at all. Running it again changes nothing.
-- A product holding the same size under both spellings would break the unique
-- (productid, size, color) rule and stop the migration; there were none on 2026-12-20.
do $$
declare
  r record;
  stock_before numeric;
  stock_after numeric;
begin
  select coalesce(sum(stock), 0) into stock_before
  from public.productsizecolors where color ilike '%mehendi%' or color ilike '%mehndi%';

  for r in
    select * from (values
      ('Mehndi Green',       'Mehendi Green'),
      ('Light Mehndi Green', 'Light Mehendi Green')
    ) as m(old_code, new_code)
  loop
    insert into public.colors (code, families, hex, sort_order)
    select r.new_code, families, hex, sort_order from public.colors where code = r.old_code
    on conflict (code) do nothing;

    update public.productsizecolors set color = r.new_code where color = r.old_code;
    update public.mockup_variations set color = r.new_code where color = r.old_code;
    update public.productimages set productcolor = r.new_code where productcolor = r.old_code;
    update public.batch_items set color = r.new_code where color = r.old_code;

    delete from public.colors where code = r.old_code;
  end loop;

  select coalesce(sum(stock), 0) into stock_after
  from public.productsizecolors where color ilike '%mehendi%' or color ilike '%mehndi%';
  if stock_after <> stock_before then
    raise exception 'mehendi green rename: stock changed from % to %', stock_before, stock_after;
  end if;
end $$;
