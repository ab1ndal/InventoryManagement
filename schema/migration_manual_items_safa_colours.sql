-- Two manual items stood for a pair of safas in different colours, typed as "Maroon, Red". An
-- item holds one colour, so the pair's colours move into the name (owner, 2026-12-20). The
-- finalized bill keeps its own name, quantity and amount.
update public.manual_items m
set name = v.new_name, color = null
from (values
  ('BCX26038', 'Maroon, Wine', 'Safa (1 Maroon, 1 Wine)'),
  ('BCX26040', 'Maroon, Red',  'Safa (1 Maroon, 1 Red)')
) as v(id, old_color, new_name)
where m.manual_item_id = v.id and m.color = v.old_color;
