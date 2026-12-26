#!/usr/bin/env bash
# Runs discount_cases.json through the live database's _promo_value and lists any case whose answer
# differs. Uses prod-dry-run.sh (rolled back): the read-only role may not call the function. The shop
# and online copies of the rule run the same cases in their tests.
set -euo pipefail
cd "$(dirname "$0")/.."
CASES="$(sed "s/'/''/g" supabase/functions/_shared/discount_cases.json)"
SQL="$(mktemp -t discount-rules).sql"
trap 'rm -f "$SQL"' EXIT
cat > "$SQL" <<SQL_END
  select count(*) as cases, count(*) filter (where got is distinct from want) as wrong,
         coalesce(string_agg(name || ': got ' || coalesce(got::text, 'null') || ', want ' || want, '; ')
                  filter (where got is distinct from want), '') as details
    from (select c ->> 'name' as name, (c ->> 'expected')::numeric as want,
                 public._promo_value(jsonb_populate_record(null::public.discounts, c -> 'discount'),
                                     (c ->> 'subtotal')::numeric) as got
            from jsonb_array_elements('$CASES'::jsonb) c) t;
SQL_END
scripts/prod-dry-run.sh "$SQL"
