import { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { RAIL_PRODUCT_COLUMNS } from "../components/home/ProductRail";
import { IN_STOCK_COLUMN, POOL_COLUMNS, POOL_PAGE, planHomeRails } from "../lib/homeRails";
import { primeProductImages } from "../lib/productImage";
import { istDayKey } from "../lib/productOrder";

// Every in-stock product's id, category and price, page by page.
async function fetchPool() {
  const pool = [];
  for (let from = 0; ; from += POOL_PAGE) {
    const { data, error } = await supabase
      .from("products")
      .select(POOL_COLUMNS)
      .gt(IN_STOCK_COLUMN, 0)
      .order("productid")
      .range(from, from + POOL_PAGE - 1);
    if (error) throw new Error(`home rail pool page from ${from} failed: ${error.message}`);
    pool.push(...data);
    if (data.length < POOL_PAGE) return pool;
  }
}

// The home rails' products, picked by planHomeRails: `curated`, `newArrivals` and one list per
// CATEGORY_RAILS entry in `rails`. A failed read leaves every rail empty (each then hides).
export default function useHomeRails() {
  const [state, setState] = useState({ loading: true, curated: [], newArrivals: [], rails: [] });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const plan = planHomeRails(await fetchPool(), istDayKey());
      const ids = [...plan.curated, ...plan.newArrivals, ...plan.rails.flat()];
      const { data, error } = ids.length
        ? await supabase.from("products").select(RAIL_PRODUCT_COLUMNS).gt(IN_STOCK_COLUMN, 0).in("productid", ids)
        : { data: [] };
      if (error) throw new Error(`home rail products failed: ${error.message}`);
      primeProductImages(data);
      const byId = new Map(data.map((p) => [p.productid, p]));
      // A piece that sold out between the two reads drops out of its rail.
      const pick = (list) => list.map((id) => byId.get(id)).filter(Boolean);
      return {
        loading: false,
        curated: pick(plan.curated),
        newArrivals: pick(plan.newArrivals),
        rails: plan.rails.map(pick),
      };
    })()
      .catch((error) => {
        console.error("useHomeRails: home rails failed to load", { error });
        return { loading: false, curated: [], newArrivals: [], rails: [] };
      })
      .then((next) => {
        if (!cancelled) setState(next);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
