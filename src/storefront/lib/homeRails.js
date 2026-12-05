// The home page's product rails. The app (HomePage) and the server HTML (seoRender) both read
// these, so the products a crawler is shown are the ones a shopper sees.
export const RAIL_SIZE = 12;

// Home rails show only pieces a customer can buy now (owner 2026-12-05); collection pages,
// /shop and product pages still list sold-out pieces, marked. In stock means what isSoldOut
// (lib/stock.js) checks: some variant has stock > 0. PostgREST applies it through an inner
// embed filtered to `IN_STOCK_COLUMN > 0`, so a rail still fills to RAIL_SIZE with buyable
// pieces instead of coming up short after the fetch.
export const IN_STOCK_EMBED = "in_stock:productsizecolors!inner(productid)";
export const IN_STOCK_COLUMN = "in_stock.stock";

// Category shortcuts and the hero come first, then these rails of the newest products.
// `maxPrice` (inclusive) limits a rail to a price range; its "View all" opens the
// collection with the same filter (?max=).
// Kurta pajamas and sarees under ₹2,000 lead: together they are ~44% of shop sales,
// and most of those sales are under ₹2,000 (bills Apr-Nov 2026, owner OK 2026-11-09).
export const CATEGORY_RAILS = [
  { slug: "kurta-pajama", title: "Kurta Pajama under ₹2,000", maxPrice: 1999 },
  { slug: "sarees", title: "Sarees under ₹2,000", maxPrice: 1999 },
  { slug: "lehengas", title: "Lehengas" },
  { slug: "kurtis", title: "Kurtis" },
  { slug: "everyday", title: "Everyday" },
  { slug: "sherwani", title: "Sherwani" },
];

export function railHref({ slug, maxPrice }) {
  return maxPrice ? `/collections/${slug}?max=${maxPrice}` : `/collections/${slug}`;
}
