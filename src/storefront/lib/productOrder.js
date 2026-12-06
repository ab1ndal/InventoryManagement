// Product ids are BC{YY}{n}: a two-digit year, then a counter that grows past three digits
// (BC25999, then BC251000). As text, BC25876 sorts above BC253019, so the database's
// `order=productid.desc` is not newest first. These order products by when they were added.
const PRODUCT_ID = /^BC(\d{2})(\d+)$/;

// Larger = added later. Ids that don't match the format sort oldest.
export function productRecency(productid) {
  const m = PRODUCT_ID.exec(productid || "");
  return m ? Number(m[1]) * 1e7 + Number(m[2]) : -1;
}

// Array.sort comparator for rows with a `productid`: newest first.
export function byNewest(a, b) {
  return productRecency(b.productid) - productRecency(a.productid);
}

// The calendar day in India (YYYY-MM-DD): the shop's day, whatever the server's time zone.
export function istDayKey(date = new Date()) {
  return new Date(date.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

// A shuffle that gives the same order for the same seed, so the app and the server HTML
// agree on a day's order and it changes the next day.
export function seededShuffle(items, seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const random = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
