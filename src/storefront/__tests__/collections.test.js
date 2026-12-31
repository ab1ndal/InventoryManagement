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

  it("has men's search pages for Jodhpuri suits, Nehru jackets and coat pant suits", () => {
    const { categoryGroup } = require("../lib/similarProducts");
    expect(getCollection("jodhpuri-suits").categoryIds).toEqual(["SJ-2P", "SJ-3P"]);
    expect(getCollection("nehru-jackets").categoryIds).toEqual(["NHJ"]);
    expect(getCollection("coat-pant-suits").categoryIds).toEqual(["S2P", "S3P", "S5P"]);
    ["jodhpuri-suits", "nehru-jackets", "coat-pant-suits", "japanese-suits"].map(getCollection).forEach((c) => {
      expect(c.seoTitle).toMatch(/for Men/);
      expect(c.subtitle).toBeTruthy();
      expect(c.colors).toBeUndefined();
    });
    // Men lists every men's suit (owner 2026-12-06) and stays their
    // "More like this" group.
    ["NHJ", "SJ-2P", "SJ-3P", "S2P", "S3P", "S5P"].forEach((id) => {
      expect(getCollection("men").categoryIds).toContain(id);
      expect(categoryGroup(id).slug).toBe("men");
    });
  });

  it("limits the winter page to shawls, sweatshirts and warm fabrics", () => {
    const { segmentsFilter } = require("../lib/collections");
    expect(segmentsFilter(getCollection("winter").segments)).toBe(
      "categoryid.in.(SHWL,SWT-SHT)," +
        "and(categoryid.in.(NHJ,BLZ,S3P),fabric.eq.Tweed)," +
        "and(categoryid.in.(NHJ),fabric.eq.Cotton Wool)," +
        "and(categoryid.in.(ST,RMS,CRD),fabric.eq.Woolen)"
    );
  });

  it("limits the Japanese page to men's suits in that fabric", () => {
    const { segmentsFilter } = require("../lib/collections");
    expect(segmentsFilter(getCollection("japanese-suits").segments)).toBe(
      "and(categoryid.in.(S2P,S3P,S5P,SJ-2P,SJ-3P),fabric.eq.Japanese)"
    );
  });

  it("puts the lowest price in a description, and leaves it out when unknown", () => {
    const { collectionDescription } = require("../lib/collections");
    const jodhpuri = getCollection("jodhpuri-suits");
    expect(collectionDescription(jodhpuri, 2995)).toContain("suits for men from ₹2,995. Shop");
    expect(collectionDescription(jodhpuri)).toContain("suits for men. Shop");
  });

  it("ends with the eight wedding function pages, in function order, titles only", () => {
    const { WEDDING_FUNCTION_SLUGS } = require("../lib/collections");
    expect(WEDDING_FUNCTION_SLUGS).toEqual([
      "engagement",
      "haldi",
      "mehendi",
      "sangeet",
      "bhaat",
      "shaadi",
      "cocktail-reception",
      "nayi-dulhan",
    ]);
    expect(COLLECTIONS.slice(-8).map((c) => c.slug)).toEqual(WEDDING_FUNCTION_SLUGS);
    WEDDING_FUNCTION_SLUGS.map(getCollection).forEach((c) => {
      expect(c.subtitle).toBeUndefined();
      expect(c.seoTitle).toMatch(/in Ghaziabad$/);
      expect(Boolean(c.categoryIds) !== Boolean(c.segments)).toBe(true);
    });
    expect(getCollection("bhaat").seoTitle).toBe("Bhaat Outfits in Ghaziabad");
    expect(JSON.stringify(getCollection("bhaat"))).not.toMatch(/mayra/i);
  });

  it("limits colours only on category pages, never on segment pages", () => {
    const colourPages = COLLECTIONS.filter((c) => c.colors);
    expect(colourPages.map((c) => c.slug)).toEqual(["haldi", "mehendi", "nayi-dulhan"]);
    colourPages.forEach((c) => {
      expect(c.categoryIds.length).toBeGreaterThan(0);
      expect(c.segments).toBeUndefined();
    });
    expect(getCollection("haldi").colors).toEqual(["Yellow", "Orange"]);
  });

  it("builds the Cocktail & Reception price bands", () => {
    const { segmentsFilter } = require("../lib/collections");
    expect(segmentsFilter(getCollection("cocktail-reception").segments)).toBe(
      "and(categoryid.in.(GWN,SA),retailprice.gte.5000)," +
        "and(categoryid.in.(LE),retailprice.gte.10000)," +
        "categoryid.in.(DRS,SKT-TOP,BLZ,S2P,S3P,S5P,SJ-2P,SJ-3P,IW,C-S3P,C-S5P,C-IW)"
    );
  });

  it("sends the retired groom and wedding guest pages to Shaadi for good", () => {
    const vercel = require("../../../vercel.json");
    ["groom", "wedding-guest"].forEach((slug) => {
      expect(getCollection(slug)).toBeNull();
      expect(vercel.redirects).toContainEqual({
        source: `/collections/${slug}`,
        destination: "/collections/shaadi",
        statusCode: 301,
      });
    });
    expect(getCollection("shaadi")).not.toBeNull();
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
