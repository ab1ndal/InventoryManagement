import { COLLECTIONS, getCollection } from "../lib/collections";

describe("collections config", () => {
  it("returns the matching collection for a known slug", () => {
    expect(getCollection("sarees")).toEqual(
      expect.objectContaining({ slug: "sarees", title: "Sarees" })
    );
  });

  it("hides the uncurated Wedding and Festive collections", () => {
    expect(getCollection("wedding")).toBeNull();
    expect(getCollection("festive")).toBeNull();
  });

  it("has a Diwali collection driven by an explicit, duplicate-free product list", () => {
    const diwali = getCollection("diwali");
    expect(diwali).toEqual(expect.objectContaining({ slug: "diwali", title: "Shaadi Shimmer" }));
    expect(diwali.productIds.length).toBeGreaterThan(0);
    expect(new Set(diwali.productIds).size).toBe(diwali.productIds.length);
    diwali.productIds.forEach((id) => expect(id).toMatch(/^BC\d+$/));
    // Product-list collections are filtered and ordered client-side.
    const { MAX_SCOPED_PRODUCT_IDS } = require("../hooks/useShopFilters");
    expect(diwali.productIds.length).toBeLessThanOrEqual(MAX_SCOPED_PRODUCT_IDS);
  });

  it("backs every header category link with a category collection", () => {
    const { NAV_LINKS } = require("../lib/siteConfig");
    NAV_LINKS.filter((l) => l.to.startsWith("/collections/")).forEach((link) => {
      const collection = getCollection(link.to.replace("/collections/", ""));
      expect(collection).not.toBeNull();
      expect((collection.productIds || collection.categoryIds).length).toBeGreaterThan(0);
    });
    const categoryLinks = NAV_LINKS.filter((l) => !["Shaadi Shimmer", "Custom Tailoring", "Shop All"].includes(l.label));
    categoryLinks.forEach((l) => expect(l.to).toMatch(/^\/collections\//));
  });

  it("backs every home page category rail with a non-empty category collection", () => {
    ["sarees", "lehengas", "kurtis", "everyday", "sherwani", "kurta-pajama"].forEach((slug) => {
      const collection = getCollection(slug);
      expect(collection).not.toBeNull();
      expect(collection.productIds).toBeUndefined();
      expect(collection.categoryIds.length).toBeGreaterThan(0);
    });
    expect(getCollection("everyday").categoryIds).toEqual(
      expect.arrayContaining(["CRD", "SHT", "KUR"])
    );
    expect(getCollection("sherwani").categoryIds).toEqual(["SW"]);
    expect(getCollection("kurta-pajama").categoryIds).toEqual(["KP"]);
  });

  it("keeps Kurtis and Men as the similar-products group for categories Everyday shares", () => {
    const { categoryGroup } = require("../lib/similarProducts");
    expect(categoryGroup("KUR").slug).toBe("kurtis");
    expect(categoryGroup("SHT").slug).toBe("men");
    expect(categoryGroup("SW").slug).toBe("men");
    expect(categoryGroup("KP").slug).toBe("men");
  });

  it("groups every child category under Kids, kept out of Men", () => {
    const { categoryGroup } = require("../lib/similarProducts");
    const childCategories = ["C-KP", "C-SW", "C-IW", "C-S3P", "C-S5P"];
    expect(getCollection("kids").categoryIds).toEqual(childCategories);
    childCategories.forEach((id) => {
      expect(categoryGroup(id).slug).toBe("kids");
      expect(getCollection("men").categoryIds).not.toContain(id);
    });
  });

  it("has a groom page of sherwanis, Jodhpuri 2-pc and 3-pc suits and Indo-western", () => {
    const { categoryGroup } = require("../lib/similarProducts");
    const groom = getCollection("groom");
    expect(groom.seoTitle).toMatch(/in Ghaziabad$/);
    expect(groom.categoryIds).toEqual(["SW", "SJ-2P", "SJ-3P", "IW"]);
    // Men stays the "More like this" group for these categories.
    expect(categoryGroup("SW").slug).toBe("men");
  });

  it("has a wedding guest page of gowns from Rs 5,000, lehengas under Rs 10,000 and 3-pc suits", () => {
    const guest = getCollection("wedding-guest");
    expect(guest.seoTitle).toMatch(/in Ghaziabad$/);
    expect(guest.segments).toEqual([
      { categoryIds: ["GWN"], minPrice: 5000 },
      { categoryIds: ["LE"], maxPrice: 10000 },
      { categoryIds: ["S3P"] },
    ]);
    const { segmentsFilter } = require("../lib/collections");
    expect(segmentsFilter(guest.segments)).toBe(
      "and(categoryid.in.(GWN),retailprice.gte.5000)," +
        "and(categoryid.in.(LE),retailprice.lt.10000)," +
        "categoryid.in.(S3P)"
    );
  });

  it("has unique slugs", () => {
    const slugs = COLLECTIONS.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("returns null for an unknown slug", () => {
    expect(getCollection("nope")).toBeNull();
  });

  it("every collection has a slug and a title", () => {
    expect(COLLECTIONS.length).toBeGreaterThan(0);
    COLLECTIONS.forEach((c) => {
      expect(typeof c.slug).toBe("string");
      expect(c.slug.length).toBeGreaterThan(0);
      expect(typeof c.title).toBe("string");
      expect(c.title.length).toBeGreaterThan(0);
    });
  });
});
