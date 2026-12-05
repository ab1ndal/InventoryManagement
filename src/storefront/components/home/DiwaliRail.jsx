import React, { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { getCollection } from "../../lib/collections";
import ProductRail, { IN_STOCK_COLUMN, RAIL_PRODUCT_COLUMNS, RAIL_SIZE } from "./ProductRail";

const DIWALI = getCollection("diwali");
// The curated list is ordered best first; the rail shows its top in-stock pieces.
const RAIL_IDS = DIWALI.productIds;

export default function DiwaliRail() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase
      .from("products")
      .select(RAIL_PRODUCT_COLUMNS)
      .gt(IN_STOCK_COLUMN, 0)
      .in("productid", RAIL_IDS)
      .then(({ data }) => {
        // `in` returns rows in database order; restore the curated order.
        const rank = new Map(RAIL_IDS.map((id, i) => [id, i]));
        const curated = (data || []).slice().sort((a, b) => rank.get(a.productid) - rank.get(b.productid));
        setProducts(curated.slice(0, RAIL_SIZE));
        setLoading(false);
      });
  }, []);

  return (
    <ProductRail
      title={DIWALI.title}
      products={products}
      loading={loading}
      viewAllHref={`/collections/${DIWALI.slug}`}
    />
  );
}
