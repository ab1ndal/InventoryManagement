-- Newest-first ordering for products (2026-12-05).
--
-- productid is text shaped BC{YY}{n}, and the counter grew past three digits (BC25999, then
-- BC251000). Ordered as text, BC25876 sorts above BC253019, so "Newest" on the storefront and the
-- crawler HTML was not newest first. added_seq is the id as a number: YY * 10,000,000 + n.
-- Generated, so every insert path (admin app, CLI, mockup-generator) fills it with no code change.
-- NULL only for an id outside the format (none today).
--
-- Column grants: after migration_cost_column_lockdown.sql, products columns are granted one by
-- one, so the storefront roles need this column granted to read or order by it.

alter table public.products
  add column if not exists added_seq bigint
  generated always as (
    case
      when productid ~ '^BC[0-9]{2}[0-9]+$'
        then substr(productid, 3, 2)::bigint * 10000000 + substr(productid, 5)::bigint
    end
  ) stored;

create index if not exists products_added_seq_idx on public.products (added_seq desc);

grant select (added_seq) on public.products to anon, authenticated;
