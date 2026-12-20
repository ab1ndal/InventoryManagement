-- Run with scripts/prod-dry-run.sh after migration_manual_items_listed_size_color.sql.
do $$
begin
  begin
    insert into public.manual_items (manual_item_id, name, categoryid, color, purchase_price, mrp)
    select 'BCX-TEST-1', 'test', categoryid, 'Not A Colour', 1, 1 from public.categories limit 1;
    raise exception 'FAIL: an unlisted colour was accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.manual_items (manual_item_id, name, categoryid, size, purchase_price, mrp)
    select 'BCX-TEST-2', 'test', categoryid, 'Not A Size', 1, 1 from public.categories limit 1;
    raise exception 'FAIL: an unlisted size was accepted';
  exception when foreign_key_violation then null;
  end;
  insert into public.manual_items (manual_item_id, name, categoryid, purchase_price, mrp)
  select 'BCX-TEST-3', 'test', categoryid, 1, 1 from public.categories limit 1;
  raise notice 'PASS manual item lists';
end $$;
