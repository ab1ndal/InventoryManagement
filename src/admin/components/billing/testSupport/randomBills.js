// Random bills for the rule tests. Seeded, so a failure names a seed that replays the same bill.
// Plain code rather than a property-testing package: these few shapes do not need one.

export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { next, int, pick, chance: (p) => next() < p };
}

const CATEGORIES = ["SA", "LE", "SU", "FB"];

export function randomItem(r, i) {
  const metre = r.chance(0.15);
  const mrp = r.pick([r.int(50, 900), r.int(900, 6000), r.int(6000, 60000), 2500, 2501, 1895, 2695]);
  const quantity = metre ? r.int(1, 12000) / 1000 : r.pick([1, 1, 1, 2, 3, r.int(4, 12)]);
  return {
    _id: String(i + 1),
    source: "inventory",
    variantid: `v${r.int(1, 4)}`,
    product_name: `Item ${i + 1}`,
    category: r.pick(CATEGORIES),
    unit_type: metre ? "meter" : "piece",
    mrp,
    quantity,
    quickDiscountPct: r.pick([0, 0, 10, 25.05, 33.333333, r.next() * 60, 100]),
    alteration_charge: r.chance(0.25) ? r.int(1, 1500) : 0,
    stitchType: r.pick(["stitched", "unstitched"]),
    gstRate: r.pick([5, 18]),
  };
}

export const randomItems = (r, max = 7) => Array.from({ length: r.int(1, max) }, (_, i) => randomItem(r, i));

export function randomDiscount(r) {
  const type = r.pick(["flat", "percentage", "buy_x_get_y", "fixed_price", "bundled_pricing", "conditional", "gst_off"]);
  return {
    code: type.toUpperCase(),
    type,
    value: type === "percentage" ? r.int(1, 60) : r.int(1, 3000),
    max_discount: r.chance(0.3) ? r.int(1, 2000) : null,
    min_total: r.chance(0.3) ? r.int(1, 8000) : null,
    category: r.chance(0.3) ? r.pick(CATEGORIES) : null,
    exclusive: r.chance(0.2),
    rules: {
      fixed_price: { fixed_total: r.int(100, 5000) },
      bundled_pricing: { bundle_qty: r.int(2, 4), bundle_price: r.int(100, 6000) },
      buy_x_get_y: { buy_qty: r.int(1, 3), get_qty: r.int(1, 2) },
      conditional: { min_total: r.int(100, 9000), value: r.int(10, 2000) },
    }[type] || {},
  };
}

/** A whole bill: lines, at most two offers, a voucher now and then, either document type. */
export function randomBill(seed) {
  const r = rng(seed);
  const items = randomItems(r);
  const offers = Array.from({ length: r.pick([0, 0, 1, 1, 2]) }, () => randomDiscount(r))
    .filter((d, i, all) => all.findIndex((o) => o.code === d.code) === i);
  return {
    r,
    items,
    offers,
    codes: offers.map((d) => d.code),
    voucher: r.chance(0.2) ? r.int(1, 2000) : 0,
    docType: r.pick(["bos", "bos", "invoice"]),
  };
}
