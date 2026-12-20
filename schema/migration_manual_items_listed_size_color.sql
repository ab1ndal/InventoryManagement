-- A manual item's size and colour must be on the lists, as for products. The form offers only
-- listed values; this also holds for the CLI and anything added later. Blank is still allowed.
alter table public.manual_items
  add constraint manual_items_size_fkey foreign key (size) references public.sizes(code),
  add constraint manual_items_color_fkey foreign key (color) references public.colors(code);
