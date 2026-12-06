import { CATEGORY_RAILS, RAIL_SIZE, planHomeRails } from "../lib/homeRails";
import { getCollection } from "../lib/collections";
import { byNewest, istDayKey, productRecency, seededShuffle } from "../lib/productOrder";

describe("productOrder", () => {
  it("orders product ids by when they were added, not as text", () => {
    const rows = ["BC25876", "BC253019", "BC26005", "BC25999", "BC251000"].map((productid) => ({ productid }));
    expect(rows.sort(byNewest).map((r) => r.productid)).toEqual([
      "BC26005",
      "BC253019",
      "BC251000",
      "BC25999",
      "BC25876",
    ]);
    expect(productRecency("not-an-id")).toBe(-1);
  });

  it("gives the Indian calendar day, which turns at 18:30 UTC", () => {
    expect(istDayKey(new Date("2026-12-05T18:29:00Z"))).toBe("2026-12-05");
    expect(istDayKey(new Date("2026-12-05T18:30:00Z"))).toBe("2026-12-06");
  });

  it("shuffles the same way for the same seed and differently for another", () => {
    const items = Array.from({ length: 40 }, (_, i) => i);
    expect(seededShuffle(items, "2026-12-05:sarees")).toEqual(seededShuffle(items, "2026-12-05:sarees"));
    expect(seededShuffle(items, "2026-12-05:sarees")).not.toEqual(seededShuffle(items, "2026-12-06:sarees"));
    expect(seededShuffle(items, "x").slice().sort((a, b) => a - b)).toEqual(items);
  });
});

describe("planHomeRails", () => {
  // Plenty of in-stock pieces in every rail's categories, plus every curated pick.
  const categories = ["KP", "SA", "LE", "KUR", "CRD", "SHT", "SW"];
  const pool = [
    ...categories.flatMap((categoryid, c) =>
      Array.from({ length: 30 }, (_, i) => ({
        productid: `BC25${c + 1}${String(i).padStart(3, "0")}`,
        categoryid,
        retailprice: i % 2 ? 1500 : 4500,
      }))
    ),
    ...getCollection("diwali").productIds.map((productid) => ({ productid, categoryid: "LE", retailprice: 9000 })),
  ];

  it("never shows one product in two rails", () => {
    const plan = planHomeRails(pool, "2026-12-05");
    const all = [...plan.curated, ...plan.newArrivals, ...plan.rails.flat()];
    expect(new Set(all).size).toBe(all.length);
    expect(plan.rails).toHaveLength(CATEGORY_RAILS.length);
    plan.rails.forEach((rail) => expect(rail).toHaveLength(RAIL_SIZE));
  });

  it("keeps Shaadi Shimmer's curated order, skipping sold-out picks", () => {
    const [soldOut, ...rest] = getCollection("diwali").productIds;
    const plan = planHomeRails(pool.filter((p) => p.productid !== soldOut), "2026-12-05");
    expect(plan.curated).toEqual(rest.slice(0, RAIL_SIZE));
  });

  it("shows the newest pieces under New Arrivals", () => {
    const plan = planHomeRails(pool, "2026-12-05");
    const expected = pool
      .filter((p) => !plan.curated.includes(p.productid))
      .sort(byNewest)
      .slice(0, RAIL_SIZE)
      .map((p) => p.productid);
    expect(plan.newArrivals).toEqual(expected);
  });

  it("keeps each category rail to its categories and price cap", () => {
    const plan = planHomeRails(pool, "2026-12-05");
    const byId = new Map(pool.map((p) => [p.productid, p]));
    CATEGORY_RAILS.forEach((rail, i) => {
      const { categoryIds } = getCollection(rail.slug);
      plan.rails[i].forEach((id) => {
        expect(categoryIds).toContain(byId.get(id).categoryid);
        if (rail.maxPrice) expect(byId.get(id).retailprice).toBeLessThanOrEqual(rail.maxPrice);
      });
    });
  });

  it("shows different pieces on different days, and the same ones all day", () => {
    const today = planHomeRails(pool, "2026-12-05");
    expect(planHomeRails(pool, "2026-12-05")).toEqual(today);
    expect(planHomeRails(pool, "2026-12-06").rails).not.toEqual(today.rails);
  });
});
