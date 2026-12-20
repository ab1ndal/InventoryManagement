-- "Mehndi" and "Mehendi Green" are the same colour (owner, 2026-12-20). Follows
-- migration_mehendi_green_spelling.sql: renames it everywhere a colour code is stored, then
-- removes the old code. Past activity_log text is left as written.
-- One DO block, so it applies whole or not at all. Running it again changes nothing.
-- A product holding the same size under both names would break the unique
-- (productid, size, color) rule and stop the migration; there were none on 2026-12-20.
do $$
declare
  stock_before numeric;
  stock_after numeric;
begin
  select coalesce(sum(stock), 0) into stock_before
  from public.productsizecolors where color in ('Mehndi', 'Mehendi Green');

  update public.productsizecolors set color = 'Mehendi Green' where color = 'Mehndi';
  update public.mockup_variations set color = 'Mehendi Green' where color = 'Mehndi';
  update public.productimages set productcolor = 'Mehendi Green' where productcolor = 'Mehndi';
  update public.batch_items set color = 'Mehendi Green' where color = 'Mehndi';
  update public.manual_items set color = 'Mehendi Green' where color = 'Mehndi';
  delete from public.colors where code = 'Mehndi';

  select coalesce(sum(stock), 0) into stock_after
  from public.productsizecolors where color = 'Mehendi Green';
  if stock_after <> stock_before then
    raise exception 'mehndi rename: stock changed from % to %', stock_before, stock_after;
  end if;
end $$;
