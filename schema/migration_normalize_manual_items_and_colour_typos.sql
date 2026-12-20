-- 1. Colour names that differ only by a typo or a hyphen become one name.
-- 2. Manual items typed before their size and colour became lists take the list's codes
--    (size rules: docs/ATTRIBUTE-NORMALIZATION-PLAN.md).
-- Left as typed, for the shop to decide: metre lengths written as a size, the "Large" safa,
-- the two accessories sized 40, and the colours Bhagwa, "Maroon, Wine" and "Maroon, Red".
-- One DO block, so it applies whole or not at all. Running it again changes nothing.
do $$
declare
  r record;
  variants_before text;
  variants_after text;
  manual_before text;
  manual_after text;
begin
  select count(*) || '/' || sum(stock) into variants_before from public.productsizecolors;
  select count(*) || '/' || sum(stock) into manual_before from public.manual_items;

  -- Not in the list yet; it takes over the settings of the name it replaces.
  insert into public.colors (code, families, hex, sort_order)
  select 'Mehendi Green Blue', families, hex, sort_order from public.colors where code = 'Mehndi Blue'
  on conflict (code) do nothing;

  for r in
    select * from (values
      ('Rama Green (Morni', 'Rama Green (Morni)'),
      ('Gazri Blue',        'Gazari Blue'),
      ('Off White Coffe',   'Off White Coffee'),
      ('Yellow-Red',        'Yellow Red'),
      ('Yellow-Blue',       'Yellow Blue'),
      ('Red and Yellow',    'Red Yellow'),
      ('Grey Light',        'Light Grey'),
      ('Ornage Blue',       'Orange Blue'),
      ('Light Mehndi',      'Light Mehendi Green'),
      ('Mehndi Blue',       'Mehendi Green Blue')
    ) as m(old_code, new_code)
  loop
    update public.productsizecolors set color = r.new_code where color = r.old_code;
    update public.mockup_variations set color = r.new_code where color = r.old_code;
    update public.productimages set productcolor = r.new_code where productcolor = r.old_code;
    update public.batch_items set color = r.new_code where color = r.old_code;
    update public.manual_items set color = r.new_code where color = r.old_code;
    delete from public.colors where code = r.old_code;
  end loop;

  update public.manual_items m set color = c.new_code
  from (values
    ('Mahroon',     'Maroon'),
    ('white',       'White'),
    ('navy blue',   'Navy Blue'),
    ('Multi',       'Multi Color'),
    ('Print',       'Printed'),
    ('Onion',       'Onion Pink'),
    ('Blue, Black', 'Blue Black'),
    ('Black, Blue', 'Black Blue')
  ) as c(old_code, new_code)
  where m.color = c.old_code;

  update public.manual_items set size = 'FREE-SIZE'
  where upper(replace(size, '-', ' ')) in ('FREE', 'FREE SIZE') and size <> 'FREE-SIZE';

  update public.manual_items m set size = z.new_code
  from (values
    ('M', 'M|38'), ('MEDIUM', 'M|38'), ('L', 'L|40'), ('Large', 'L|40'), ('XL', 'XL|42'), ('2XL', '2XL|44')
  ) as z(old_code, new_code)
  where m.size = z.old_code and m.categoryid <> 'GSFa';

  -- A bare number is a chest size except on pants, where it is the waist.
  update public.manual_items m set size = z.new_code
  from (values
    ('34', 'XS|34'), ('36', 'S|36'), ('38', 'M|38'), ('40', 'L|40'), ('42', 'XL|42'), ('44', '2XL|44')
  ) as z(old_code, new_code)
  where m.size = z.old_code and m.categoryid in ('SJ-3P', 'S2P', 'S3P', 'IW', 'NHJ', 'KP', 'T-SHT', 'BLZ');

  -- Children's kurta pajama: size n is written n|n+20.
  update public.manual_items m set size = z.new_code
  from (values ('24', '4|24'), ('28', '8|28')) as z(old_code, new_code)
  where m.size = z.old_code and m.categoryid = 'C-KP';

  select count(*) || '/' || sum(stock) into variants_after from public.productsizecolors;
  select count(*) || '/' || sum(stock) into manual_after from public.manual_items;
  if variants_after <> variants_before or manual_after <> manual_before then
    raise exception 'normalize: rows or stock changed (variants % to %, manual % to %)',
      variants_before, variants_after, manual_before, manual_after;
  end if;
end $$;
