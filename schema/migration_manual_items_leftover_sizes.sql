-- Manual items whose typed size or colour has no match on the lists (owner, 2026-12-20).
-- A fabric length or a typed "Large" moves into the name; Bhagwa is not a colour here, so it
-- moves there too. Bills keep their own names and amounts. Each row changes only while it still
-- holds the typed value, so running this again changes nothing.
update public.manual_items m
set name = v.new_name, size = v.new_size, color = v.new_color
from (values
  ('BCX26008', '5 m',        'Blue',      'Dress Cloth 5 m',     null,        'Blue'),
  ('BCX26015', '3.5 Meter',  'Off White', 'Kurta Fabric 3.5 m',  null,        'Off White'),
  ('BCX26043', '2.5 Meter',  'White',     'Fabric Pajama 2.5 m', null,        'White'),
  ('BCX26044', '2.75 Meter', 'Golden',    'Kurta Fabric 2.75 m', null,        'Golden'),
  ('BCX26045', 'Large',      'White',     'Safa Large',          'FREE-SIZE', 'White'),
  ('BCX26144', null,         'Bhagwa',    'Bhagwa Fabric',       null,        null)
) as v(id, old_size, old_color, new_name, new_size, new_color)
where m.manual_item_id = v.id
  and m.size is not distinct from v.old_size
  and m.color is not distinct from v.old_color;
