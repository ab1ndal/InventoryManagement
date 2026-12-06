import {
  sortOrderClause,
  SORT_OPTIONS,
  CURATED_SORT,
  sortOptionsFor,
  sortByCuratedOrder,
  FEATURED_GROUPS,
  featuredGroup,
  featuredOrder,
} from "../hooks/sortOptions";

describe("sortOrderClause", () => {
  it("defaults to newest (added_seq desc, the productid number)", () => {
    expect(sortOrderClause("newest")).toEqual({ column: "added_seq", ascending: false });
    expect(sortOrderClause(undefined)).toEqual({ column: "added_seq", ascending: false });
  });
  it("maps price ascending", () => {
    expect(sortOrderClause("price_asc")).toEqual({ column: "retailprice", ascending: true });
  });
  it("maps price descending", () => {
    expect(sortOrderClause("price_desc")).toEqual({ column: "retailprice", ascending: false });
  });
  it("exposes three options whose values round-trip through sortOrderClause", () => {
    expect(SORT_OPTIONS.map((o) => o.value)).toEqual(["newest", "price_asc", "price_desc"]);
    SORT_OPTIONS.forEach((o) => expect(sortOrderClause(o.value)).toBeTruthy());
  });
});

describe("curated sort", () => {
  it("offers Featured first only for a curated product list", () => {
    expect(sortOptionsFor(false)).toEqual(SORT_OPTIONS);
    const curated = sortOptionsFor(true);
    expect(curated[0]).toEqual({ value: CURATED_SORT, label: "Featured" });
    expect(curated.slice(1)).toEqual(SORT_OPTIONS);
  });

  it("orders rows by their position in the curated id list", () => {
    const rows = [{ productid: "C" }, { productid: "A" }, { productid: "B" }];
    expect(sortByCuratedOrder(rows, ["A", "B", "C"]).map((r) => r.productid)).toEqual(["A", "B", "C"]);
    expect(rows.map((r) => r.productid)).toEqual(["C", "A", "B"]);
  });
});

describe("wedding featured order", () => {
  const groupName = (categoryid) => (FEATURED_GROUPS[featuredGroup(categoryid)] || { name: "other" }).name;

  it("assigns categories to their groups", () => {
    expect(["LE", "SA"].map(groupName)).toEqual(["bride", "bride"]);
    expect(["SW", "S3P", "KP", "JDA", "GSFa"].map(groupName)).toEqual(Array(5).fill("groom"));
    expect(groupName("GWN")).toBe("gown");
    // SHR is the women's sharara.
    expect(["SHR", "ST", "RMS", "CRD"].map(groupName)).toEqual(Array(4).fill("womens_suit"));
    expect(["C-KP", "C-SW", "C-S5P"].map(groupName)).toEqual(Array(3).fill("kids"));
    expect(["SHWL", "DPT", "ACC", undefined].map(groupName)).toEqual(Array(4).fill("other"));
  });

  it("takes one from each group in turn, skipping exhausted groups", () => {
    const rows = [
      { productid: "BC25001", categoryid: "S3P" },
      { productid: "BC25002", categoryid: "S2P" },
      { productid: "BC25003", categoryid: "SW" },
      { productid: "BC25004", categoryid: "LE" },
      { productid: "BC25005", categoryid: "SHWL" },
      { productid: "BC25006", categoryid: "C-KP" },
      { productid: "BC25007", categoryid: "ST" },
      { productid: "BC25008", categoryid: "SA" },
      { productid: "BC25009", categoryid: "GWN" },
    ];
    expect(featuredOrder(rows).map((r) => r.productid)).toEqual([
      "BC25008", // bride
      "BC25003", // groom
      "BC25009", // gown
      "BC25007", // women's suit
      "BC25006", // kids
      "BC25005", // other
      "BC25004", // bride
      "BC25002", // groom
      "BC25001", // groom
    ]);
    expect(rows[0].productid).toBe("BC25001");
  });

  it("orders each group newest first by number, not text", () => {
    const rows = [
      { productid: "BC25876", categoryid: "LE" },
      { productid: "BC253019", categoryid: "LE" },
      { productid: "BC24999", categoryid: "LE" },
    ];
    expect(featuredOrder(rows).map((r) => r.productid)).toEqual(["BC253019", "BC25876", "BC24999"]);
  });
});
