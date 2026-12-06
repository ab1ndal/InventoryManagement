import { byNewest } from "../lib/productOrder";

export const SORT_OPTIONS = [
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
];

// Owner-curated display order of a product-list collection (Diwali), or the
// wedding pages' group rotation (featuredOrder). Only offered, and the
// default, on those pages.
export const CURATED_SORT = "featured";

export function sortOptionsFor(curated) {
  return curated ? [{ value: CURATED_SORT, label: "Featured" }, ...SORT_OPTIONS] : SORT_OPTIONS;
}

// `in` filters return rows in database order; put them back in list order.
export function sortByCuratedOrder(rows, productIds) {
  const rank = new Map(productIds.map((id, i) => [id, i]));
  return rows.slice().sort((a, b) => rank.get(a.productid) - rank.get(b.productid));
}

// Wedding pages' Featured groups, in rotation order (owner's choice). A
// category in none of them (shawls, dupattas, accessories) is "other", last.
export const FEATURED_GROUPS = [
  { name: "bride", categoryIds: ["LE", "SA"] },
  {
    name: "groom",
    categoryIds: [
      "SW", "SJ-2P", "SJ-3P", "S2P", "S3P", "S5P", "IW", "NHJ", "KP", "SK", "BLZ",
      "GSFa", "GMala", "GD", "J-SF", "J-PS", "J-S", "JDA",
    ],
  },
  { name: "gown", categoryIds: ["GWN"] },
  // SHR is the women's sharara, not a sherwani.
  { name: "womens_suit", categoryIds: ["ST", "RMS", "SHR", "SKT-TOP", "KUR", "DRS", "CRD"] },
  // Every kids' category id starts with "C-".
  { name: "kids", categoryPrefix: "C-" },
];

// Index into FEATURED_GROUPS; FEATURED_GROUPS.length = other.
export function featuredGroup(categoryid) {
  const i = FEATURED_GROUPS.findIndex((g) =>
    g.categoryPrefix ? (categoryid || "").startsWith(g.categoryPrefix) : g.categoryIds.includes(categoryid)
  );
  return i === -1 ? FEATURED_GROUPS.length : i;
}

// Newest first within each group, then one from each group in turn, so a
// mixed wedding page doesn't open on a wall of one kind (men's suits used to
// bury the bridal lehengas). Exhausted groups drop out of the rotation.
export function featuredOrder(rows) {
  const groups = Array.from({ length: FEATURED_GROUPS.length + 1 }, () => []);
  rows.forEach((r) => groups[featuredGroup(r.categoryid)].push(r));
  groups.forEach((g) => g.sort(byNewest));
  const out = [];
  for (let i = 0; out.length < rows.length; i++) {
    groups.forEach((g) => {
      if (i < g.length) out.push(g[i]);
    });
  }
  return out;
}

// Maps a sort selection to a Supabase .order() clause.
export function sortOrderClause(sortBy) {
  switch (sortBy) {
    case "price_asc":
      return { column: "retailprice", ascending: true };
    case "price_desc":
      return { column: "retailprice", ascending: false };
    case "newest":
    default:
      // productid sorts as text (BC25876 above BC253019); added_seq is its number.
      return { column: "added_seq", ascending: false };
  }
}
