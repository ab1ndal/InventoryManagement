import fs from "fs";
import path from "path";
import { CACHE_DEGRADED, CACHE_RENDERED, renderResponse } from "../handler";
import { renderHtml } from "../html";
import { describePage } from "../pages";
import { COLLECTIONS, collectionDescription } from "../../storefront/lib/collections";
import { HERO_SLIDES, HERO_PORTRAIT_MEDIA, HERO_WIDE_MEDIA } from "../../storefront/lib/heroSlides";
import { CATEGORY_RAILS, POOL_PAGE, planHomeRails, railHref } from "../../storefront/lib/homeRails";
import { istDayKey } from "../../storefront/lib/productOrder";
import { CATEGORY_LINKS } from "../../storefront/lib/siteConfig";
import { buildSitemap, sitemapResponse } from "../sitemap";

const shell = fs.readFileSync(path.join(__dirname, "../../../public/index.html"), "utf8");
const IMG = "https://x.supabase.co/storage/v1/object/public/mockups/BC1/a.webp";
const product = {
  public_id: "k7x2m",
  productid: "BC1",
  name: "Silk Saree",
  description: "**Yellow** silk saree",
  retailprice: 2195,
  fabric: "Silk",
  categories: { name: "Saree" },
  productimages: [{ imageurl: IMG, displayorder: 0 }],
  productsizecolors: [{ stock: 0 }, { stock: 2 }],
};
const P = "product/silk-saree-k7x2m";
// Valid public ids for long fixture lists: index i written in the id alphabet.
const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const idFor = (i) =>
  Array.from({ length: 5 }, (_, k) => ID_ALPHABET[Math.floor(i / ID_ALPHABET.length ** k) % ID_ALPHABET.length]).join("");
const rest = (rows = [product]) => jest.fn(() => Promise.resolve(rows));
const ld = (page, type) => page.jsonLd.find((j) => j["@type"] === type);

describe("describePage", () => {
  test("the home page preloads the first hero slide, one file per device, matching the app's breakpoint", async () => {
    const html = renderHtml(shell, await describePage("", rest()));
    const { url, mobileUrl } = HERO_SLIDES[0].images[0];
    expect(html).toContain(`<link rel="preload" as="image" href="${mobileUrl}" media="${HERO_PORTRAIT_MEDIA}" fetchpriority="high"/>`);
    expect(html).toContain(`<link rel="preload" as="image" href="${url}" media="${HERO_WIDE_MEDIA}" fetchpriority="high"/>`);
    expect(html.match(/rel="preload" as="image"/g)).toHaveLength(2);
  });

  test("a product preloads its first photo and its text copies stay lazy, so one file is downloaded", async () => {
    const images = [
      { imageurl: IMG, displayorder: 0 },
      { imageurl: IMG.replace("a.webp", "b.webp"), displayorder: 1 },
    ];
    const html = renderHtml(shell, await describePage(P, rest([{ ...product, productimages: images }])));
    const first = "https://www.bindalscreations.com/images/BC1/a_1200.webp";
    expect(html.match(/rel="preload" as="image"[^>]*>/g)).toEqual([
      `rel="preload" as="image" href="${first}" fetchpriority="high"/>`,
    ]);
    expect(html).toContain(`<img src="${first}"`);
    expect(html).not.toContain("_600.webp");
    const photos = html.match(/<img src="[^"]*BC1\/[^>]*>/g);
    expect(photos).toHaveLength(2);
    photos.forEach((tag) => expect(tag).toContain('loading="lazy"'));
  });

  test("a newest-first grid preloads its first two card photos at the width the cards ask for", async () => {
    const card = (i) => ({
      ...product,
      public_id: idFor(i),
      productid: `BC${i}`,
      productimages: [{ imageurl: IMG.replace("BC1/a", `BC${i}/a`), displayorder: 0 }],
    });
    const rows = [card(1), card(2), card(3)];
    for (const path of ["collections/sarees", "shop"]) {
      const page = await describePage(path, rest(rows));
      expect(page.preloadImages).toEqual([
        { href: "https://www.bindalscreations.com/images/BC1/a_600.webp" },
        { href: "https://www.bindalscreations.com/images/BC2/a_600.webp" },
      ]);
    }
  });

  test("a page whose first read is known starts it before the app downloads", async () => {
    const early = async (path) => (await describePage(path, rest())).earlyRead;
    expect((await early(P)).query).toContain("public_id=eq.k7x2m");
    expect((await early("collections/sarees")).query).toContain("categoryid=in.");
    expect((await early("shop")).query).not.toContain("categoryid=in.");
    // Filtered by colour, or ordered in the browser.
    expect(await early("collections/haldi")).toBeNull();
    expect(await early("collections/shaadi")).toBeNull();

    const html = renderHtml(shell, await describePage(P, rest()), "anon-key");
    const script = html.match(/<script>(try\{if\(!Object[\s\S]*?)<\/script>/)[1];
    expect(html.indexOf(script)).toBeLessThan(html.indexOf("<title"));
    const run = (storage) => {
      const win = {};
      const fetch = jest.fn(() => Promise.resolve({ status: 200 }));
      // eslint-disable-next-line no-new-func
      new Function("window", "localStorage", "fetch", "AbortSignal", script)(win, storage, fetch, { timeout: () => null });
      return { win, fetch };
    };
    const anonymous = run({});
    const url = `/sb-rest/${(await early(P)).query}`;
    expect(anonymous.fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ headers: { Accept: "application/vnd.pgrst.object+json", apikey: "anon-key" } })
    );
    expect(Object.keys(anonymous.win.__earlyReads)).toEqual([url]);
    expect(run({ "sb-ref-auth-token": "x" }).fetch).not.toHaveBeenCalled();
  });

  test("curated and wedding grids, which the app orders differently, preload nothing", async () => {
    for (const slug of ["diwali", "mehendi"]) {
      const page = await describePage(`collections/${slug}`, rest());
      expect(page.preloadImages).toEqual([]);
    }
  });

  test("a product with no photo preloads nothing", async () => {
    const html = renderHtml(shell, await describePage(P, rest([{ ...product, productimages: [] }])));
    expect(html).not.toContain('rel="preload" as="image"');
  });

  test("a product gives real text, an offer in rupees and a canonical URL", async () => {
    const page = await describePage(P, rest());
    expect(page.status).toBe(200);
    expect(page.canonical).toBe("/product/silk-saree-k7x2m");
    expect(page.bodyHtml).toContain("Yellow silk saree");
    expect(page.bodyHtml).toContain('href="/collections/sarees"');
    const offer = ld(page, "Product").offers;
    expect([offer.price, offer.priceCurrency, offer.availability]).toEqual([2195, "INR", "https://schema.org/InStock"]);
  });

  test("a product's offer and the store state the published return policy", async () => {
    const page = await describePage(P, rest());
    const policy = ld(page, "Product").offers.hasMerchantReturnPolicy;
    expect(policy.merchantReturnDays).toBe(7);
    expect(policy.returnFees).toBe("https://schema.org/ReturnFeesCustomerResponsibility");
    expect(policy.refundType).toBe("https://schema.org/FullRefund");
    expect(policy.merchantReturnLink).toBe("https://www.bindalscreations.com/policies/returns");
    const contact = await describePage("contact", rest());
    expect(ld(contact, "ClothingStore").hasMerchantReturnPolicy).toEqual(policy);
  });

  test("the store states free delivery across India from the checkout threshold, and no rate below it", async () => {
    const contact = await describePage("contact", rest());
    const conditions = ld(contact, "ClothingStore").hasShippingService.shippingConditions;
    expect(conditions.shippingDestination.addressCountry).toBe("IN");
    expect(conditions.orderValue).toEqual({ "@type": "MonetaryAmount", minValue: 5000, currency: "INR" });
    expect(conditions.shippingRate).toEqual({ "@type": "MonetaryAmount", value: 0, currency: "INR" });
  });

  test("all-products links every product, across pages of results", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ public_id: idFor(i), productid: `BC${i}`, name: `Piece ${i}` }));
    const q = jest
      .fn()
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([{ public_id: "zzzzz", productid: "BC-last", name: "Last <Piece>" }]);
    const page = await describePage("all-products", q);
    expect([page.status, page.canonical]).toEqual([200, "/all-products"]);
    expect(q.mock.calls[0][0]).toContain("select=public_id,");
    expect(page.bodyHtml).toContain(`href="/product/piece-0-${idFor(0)}"`);
    expect(page.bodyHtml).toContain('href="/product/last-piece-zzzzz"');
    expect(page.bodyHtml).not.toContain('href="/product/BC');
    expect(page.bodyHtml).toContain("Last &lt;Piece&gt;");
    expect(q).toHaveBeenCalledTimes(2);
    expect(q.mock.calls[1][0]).toContain("offset=1000");
  });

  test("a product with no stock says so", async () => {
    const page = await describePage(P, rest([{ ...product, productsizecolors: [{ stock: 0 }] }]));
    expect(ld(page, "Product").offers.availability).toBe("https://schema.org/OutOfStock");
    expect(page.bodyHtml).toContain("Sold out");
  });

  test("a product is looked up by its public id and never shows its product code, except inside photo addresses", async () => {
    const code = "BC253135";
    const imageurl = `https://x.supabase.co/storage/v1/object/public/mockups/${code}/a.webp`;
    const q = rest([{ ...product, productid: code, productimages: [{ imageurl, displayorder: 0 }] }]);
    const page = await describePage(P, q);
    expect(q.mock.calls[0][0]).toMatch(/^products\?public_id=eq\.k7x2m&select=public_id,productid,name:display_title,/);
    expect(page.status).toBe(200);
    expect(ld(page, "Product").sku).toBe("k7x2m");
    expect(ld(page, "Product").offers.url).toBe("https://www.bindalscreations.com/product/silk-saree-k7x2m");
    const html = renderHtml(shell, page);
    expect(html).toContain('rel="canonical" href="https://www.bindalscreations.com/product/silk-saree-k7x2m"');
    const withoutPhotos = html.replace(new RegExp(`https://www\\.bindalscreations\\.com/images/${code}/[^"\\s]*`, "g"), "");
    expect(withoutPhotos).not.toMatch(new RegExp(code, "i"));
  });

  test("an old or differently written address moves to the current one, keeping the query string", async () => {
    const stale = await describePage("product/old-name-k7x2m", rest(), "?utm_source=wa&gclid=1");
    expect([stale.status, stale.location]).toEqual([301, "/product/silk-saree-k7x2m?utm_source=wa&gclid=1"]);
    const upper = await describePage("product/K7X2M", rest());
    expect([upper.status, upper.location]).toEqual([301, "/product/silk-saree-k7x2m"]);
    const shouting = await describePage("product/Silk-Saree-k7x2m", rest());
    expect([shouting.status, shouting.location]).toEqual([301, "/product/silk-saree-k7x2m"]);
  });

  test("a product with no slug lives at its id alone", async () => {
    const page = await describePage("product/k7x2m", rest([{ ...product, name: "" }]));
    expect([page.status, page.canonical]).toEqual([200, "/product/k7x2m"]);
  });

  test.each(["product/BC253135", "product/bc25001"])("the old address %s is gone, without asking the database", async (p) => {
    const q = rest();
    const page = await describePage(p, q);
    expect([page.status, page.noindex]).toEqual([410, true]);
    expect(page.location).toBeUndefined();
    expect(q).not.toHaveBeenCalled();
  });

  test("a valid id the storefront cannot see (no photos, no price) is a 404", async () => {
    const page = await describePage("product/nope-zzzzz", rest([]));
    expect([page.status, page.noindex]).toEqual([404, true]);
  });

  test.each(["product/NOPE", "product/bc2501", "product/cotton-saree-k7x0m", "collections/nope", "no-such-page", "product/a%2Cb", "product/a.b"])(
    "%s is a real 404, and noindex",
    async (p) => {
      const page = await describePage(p, rest([]));
      expect([page.status, page.noindex]).toEqual([404, true]);
    }
  );

  test("a malformed product id never reaches the database", async () => {
    const q = rest();
    await describePage("product/x&select=purchaseprice", q);
    expect(q).not.toHaveBeenCalled();
  });

  test("database text cannot inject markup", async () => {
    const page = await describePage("product/script-alert-1-script-k7x2m", rest([{ ...product, name: "<script>alert(1)</script>" }]));
    expect(page.status).toBe(200);
    expect(page.bodyHtml).not.toContain("<script>");
    const html = renderHtml(shell, page);
    expect(html).not.toContain("<script>alert(1)");
  });

  test("every description leads with name, price and town; a long one is cut at a word", async () => {
    const thin = await describePage(P, rest([{ ...product, description: "Yellow Green" }]));
    expect(thin.description).toBe("Silk Saree, ₹2,195, from Bindal's Creation in Ghaziabad. Yellow Green");
    const words = "word ".repeat(60).trim();
    const long = await describePage(P, rest([{ ...product, description: words }]));
    expect(long.description.length).toBeLessThanOrEqual(160);
    expect(long.description).toMatch(/^Silk Saree, ₹2,195, from Bindal's Creation in Ghaziabad\. word word/);
    expect(long.description).toMatch(/word…$/);
  });

  test("every photo is shown and described by its colour and view", async () => {
    const images = [
      { imageurl: IMG, displayorder: 1, productcolor: "Green" },
      { imageurl: IMG, displayorder: 0, productcolor: "Yellow" },
    ];
    const page = await describePage(P, rest([{ ...product, productimages: images }]));
    expect(page.bodyHtml).toContain('alt="Silk Saree in Yellow, view 1"');
    expect(page.bodyHtml).toContain('alt="Silk Saree in Green, view 2"');
    expect(ld(page, "Product").image).toHaveLength(2);
  });

  test("a colour already in the name is not repeated", async () => {
    const page = await describePage(
      "product/green-silk-saree-k7x2m",
      rest([{ ...product, name: "Green Silk Saree", productimages: [{ imageurl: IMG, productcolor: "Green" }] }])
    );
    expect(page.bodyHtml).toContain('alt="Green Silk Saree"');
  });

  test("a product names its colour only when it has one", async () => {
    const one = [{ stock: 1, color: "Red" }, { stock: 0, color: "Red" }];
    const two = [{ stock: 1, color: "Red" }, { stock: 1, color: "Blue" }];
    expect(ld(await describePage(P, rest([{ ...product, productsizecolors: one }])), "Product").color).toBe("Red");
    expect(ld(await describePage(P, rest([{ ...product, productsizecolors: two }])), "Product").color).toBeUndefined();
  });

  test("a product links its collection and similar pieces, leaving out sold-out ones", async () => {
    const inStock = { public_id: "m3n4p", productid: "BC2", name: "Other Saree", retailprice: 2000, productsizecolors: [{ stock: 1 }], productimages: [] };
    const soldOut = { public_id: "q5r6s", productid: "BC3", name: "Gone Saree", retailprice: 2000, productsizecolors: [{ stock: 0 }], productimages: [] };
    const q = jest
      .fn()
      .mockResolvedValueOnce([{ ...product, categoryid: "SA" }])
      .mockResolvedValueOnce([inStock, soldOut]);
    const page = await describePage(P, q);
    expect(q.mock.calls[1][0]).toContain("categoryid=in.(SA)");
    expect(q.mock.calls[1][0]).toContain("productid=neq.BC1");
    expect(q.mock.calls[1][0]).toContain("select=public_id,");
    expect(page.bodyHtml).toContain('href="/product/other-saree-m3n4p"');
    expect(page.bodyHtml).not.toContain('href="/product/gone-saree-q5r6s"');
    expect(page.bodyHtml).toContain("View all Sarees");
    expect(ld(page, "BreadcrumbList").itemListElement[1].item).toBe("https://www.bindalscreations.com/collections/sarees");
  });

  test("every collection has its own search title and a full description", async () => {
    const titles = COLLECTIONS.map((c) => c.seoTitle);
    expect(new Set(titles).size).toBe(COLLECTIONS.length);
    COLLECTIONS.forEach((c) => {
      [undefined, 12995].forEach((price) => {
        const text = collectionDescription(c, price);
        expect(text).not.toContain("{");
        expect(text.length).toBeGreaterThanOrEqual(80);
        expect(text.length).toBeLessThanOrEqual(160);
      });
    });
    const page = await describePage("collections/lehengas", rest());
    expect(page.title).toBe("Bridal & Festive Lehengas in Ghaziabad");
  });

  test("the store shows real shop photos, its map and its pin", async () => {
    const store = ld(await describePage("", rest()), "ClothingStore");
    expect(store.image[0]).toBe("https://www.bindalscreations.com/store/store-front.webp");
    expect(store.geo.latitude).toBeCloseTo(28.67, 2);
    expect(store.hasMap).toContain("maps.google.com");
  });

  test("the FAQ answers are structured data", async () => {
    const page = await describePage("faq", rest());
    expect(ld(page, "FAQPage").mainEntity.length).toBeGreaterThan(5);
    expect(page.bodyHtml).toContain("<h2>");
  });

  test("a FAQ answer with a link ends with its label, in the text and in the structured answer", async () => {
    const page = await describePage("faq", rest());
    expect(page.bodyHtml).toMatch(/See our <a href="\/policies\/returns">Returns &amp; Exchange policy<\/a>\.<\/p>/);
    const answers = ld(page, "FAQPage").mainEntity.map((q) => q.acceptedAnswer.text);
    expect(answers.find((a) => a.startsWith("Damaged or wrong items"))).toMatch(/See our Returns & Exchange policy\.$/);
    expect(answers.some((a) => /See our$/.test(a))).toBe(false);
  });

  test("the FAQ answers cash on delivery, free shipping, plus sizes and shop hours, in text and structured data", async () => {
    const page = await describePage("faq", rest());
    const answers = Object.fromEntries(ld(page, "FAQPage").mainEntity.map((q) => [q.name, q.acceptedAnswer.text]));
    expect(answers["Do you offer cash on delivery?"]).toMatch(/^Not yet\. Online orders are paid online/);
    expect(answers["Is shipping free?"]).toContain("₹5,000 and above");
    expect(answers["Do you have plus sizes?"]).toContain("2XL to 6XL");
    expect(answers["What are your shop hours?"]).toBe(
      "The shop is open 10 AM to 8:30 PM. It is usually closed on Tuesdays, so please call first."
    );
    expect(page.bodyHtml).toContain("<h2>Do you offer cash on delivery?</h2><p>Not yet. Online orders are paid online");
    expect(page.bodyHtml).toContain("<h2>What are your shop hours?</h2><p>The shop is open 10 AM to 8:30 PM.");
  });

  test("the home page lists the same rails the app shows, picked by the app's planner", async () => {
    const pool = [
      { productid: "BC25001", categoryid: "SA", retailprice: 1500 },
      { productid: "BC26001", categoryid: "KP", retailprice: 1200 },
    ];
    const cards = pool.map(({ productid }) => ({ ...product, productid, public_id: productid.toLowerCase() }));
    const q = jest.fn((query) => Promise.resolve(query.startsWith("products?select=productid,") ? pool : cards));
    const page = await describePage("", q);
    const queries = q.mock.calls.map(([query]) => query);
    expect(queries).toHaveLength(2);
    // Only pieces a customer can buy now, like the app's rails.
    queries.forEach((query) => {
      expect(query).toContain("in_stock:productsizecolors!inner(productid)");
      expect(query).toContain("&in_stock.stock=gt.0");
    });
    expect(queries[0]).toContain(`&order=productid&limit=${POOL_PAGE}&offset=0`);
    const plan = planHomeRails(pool, istDayKey());
    expect(queries[1]).toContain(
      `&productid=in.(${[...plan.curated, ...plan.newArrivals, ...plan.rails.flat()].join(",")})`
    );
    expect(page.bodyHtml).toContain('<h2><a href="/collections/diwali">Shaadi Shimmer</a></h2>');
    expect(page.bodyHtml).toContain('<h2><a href="/shop">New Arrivals</a></h2>');
    CATEGORY_RAILS.filter((_, i) => plan.rails[i].length).forEach((rail) =>
      expect(page.bodyHtml).toContain(`<h2><a href="${railHref(rail)}">${rail.title}</a></h2>`)
    );
  });

  test("the custom tailoring page shows the Hinglish line and the occasions the app shows", async () => {
    const { bodyHtml } = await describePage("customize", rest());
    expect(bodyHtml).toContain('<p lang="hi-Latn">Photo bhejiye, hum bana denge.</p>');
    expect(bodyHtml).toContain("Shaadi · Sangeet · Mehendi · Haldi · Reception · Festivals");
  });

  test("every page links collections, privacy and terms in plain HTML", async () => {
    const { bodyHtml } = await describePage("about", rest());
    ["/collections", "/policies/privacy", "/policies/terms"].forEach((to) =>
      expect(bodyHtml).toContain(`<a href="${to}">`)
    );
  });

  test("the website names its alternate spellings and promises no site search", async () => {
    const site = ld(await describePage("", rest()), "WebSite");
    expect(site.alternateName).toEqual(["Bindals Creation", "Bindal's Creations"]);
    expect(site.potentialAction).toBeUndefined();
  });

  test("a product lists its in-stock sizes, delivery and returns, and says so in structured data", async () => {
    const variants = [
      { stock: 1, color: "Red", size: "XL|42" },
      { stock: 2, color: "Red", size: "S|36" },
      { stock: 0, color: "Red", size: "M|38" },
    ];
    const page = await describePage(P, rest([{ ...product, categoryid: "SA", productsizecolors: variants }]));
    expect(page.bodyHtml).toContain("<li>Sizes: S (36), XL (42)</li>");
    expect(page.bodyHtml).toContain("Dispatches in 2 days · Delivered in 5–7 days · 7-day returns, exchange in store");
    const p = ld(page, "Product");
    expect(p.size).toEqual(["S (36)", "XL (42)"]);
    expect(p.audience).toEqual({ "@type": "PeopleAudience", suggestedGender: "female", suggestedAgeGroup: "adult" });
    expect(p.offers.seller).toEqual({ "@id": "https://www.bindalscreations.com/#store", name: "Bindal's Creation" });
    expect(p.offers.shippingDetails).toBeUndefined();
    expect(p.offers.priceValidUntil).toBeUndefined();
  });

  test("a sold-out product lists no sizes and no dispatch promise, and an unknown category no audience", async () => {
    const page = await describePage(
      P,
      rest([{ ...product, categoryid: "JNS", productsizecolors: [{ stock: 0, size: "M|38" }] }])
    );
    expect(page.bodyHtml).not.toContain("Sizes:");
    expect(page.bodyHtml).not.toContain("Dispatches");
    expect(page.bodyHtml).toContain("7-day returns");
    const p = ld(page, "Product");
    expect([p.size, p.audience]).toEqual([undefined, undefined]);
  });

  test("the home page describes the store, with the shop's closed day left out", async () => {
    const store = ld(await describePage("", rest()), "ClothingStore");
    expect(store.address.postalCode).toBe("201001");
    expect(store.openingHoursSpecification.dayOfWeek).not.toContain("Tuesday");
  });

  test("a collection lists its products and a trailing slash is the same page", async () => {
    const q = rest();
    const page = await describePage("collections/sarees/", q);
    expect(q.mock.calls[0][0]).toContain("categoryid=in.(SA)");
    expect(page.canonical).toBe("/collections/sarees");
    expect(page.bodyHtml).toContain('href="/product/silk-saree-k7x2m"');
  });

  test.each([
    ["jodhpuri-suits", "SJ-2P,SJ-3P", "Jodhpuri Suits", "Handpicked Jodhpuri Suits for Men, 2 & 3 Piece"],
    ["nehru-jackets", "NHJ", "Nehru Jackets", "Nehru Jackets for Men: Velvet, 4 Pocket & More"],
    ["coat-pant-suits", "S2P,S3P,S5P", "Coat Pant Suits", "Coat Pant for Men: 2, 3 & 5 Piece Suits"],
  ])("the men's %s page is rendered for crawlers", async (slug, categories, h1, title) => {
    const q = rest();
    const page = await describePage(`collections/${slug}`, q);
    expect(q.mock.calls[0][0]).toContain(`categoryid=in.(${categories})`);
    expect(page.status).toBe(200);
    expect(page.title).toBe(title);
    expect(page.canonical).toBe(`/collections/${slug}`);
    expect(page.bodyHtml).toContain(`<h1>${h1}</h1>`);
    expect(page.bodyHtml).toContain('href="/product/silk-saree-k7x2m"');
  });

  test("a collection description carries the lowest price in stock", async () => {
    const q = jest.fn((query) => Promise.resolve(query.includes("order=retailprice.asc") ? [{ retailprice: 2995 }] : [product]));
    const page = await describePage("collections/jodhpuri-suits", q);
    expect(page.description).toContain("suits for men from ₹2,995.");
    const priceQuery = q.mock.calls.map(([query]) => query).find((query) => query.includes("retailprice.asc"));
    expect(priceQuery).toContain("in_stock.stock=gt.0");
    const soldOut = jest.fn((query) => Promise.resolve(query.includes("order=retailprice.asc") ? [] : [product]));
    expect((await describePage("collections/jodhpuri-suits", soldOut)).description).toContain("suits for men. Shop");
  });

  test("a price-banded collection queries each category with its own price band", async () => {
    const q = rest();
    const page = await describePage("collections/cocktail-reception", q);
    expect(q.mock.calls[0][0]).toContain(
      "or=(and(categoryid.in.(GWN,SA),retailprice.gte.5000),and(categoryid.in.(LE),retailprice.gte.10000),categoryid.in.(DRS,"
    );
    expect(page.canonical).toBe("/collections/cocktail-reception");
  });

  test("a colour collection looks up its families' codes, then matches variants in them", async () => {
    const green = { imageurl: IMG.replace("a.webp", "green.webp"), displayorder: 0, productcolor: "Green" };
    const yellow = { imageurl: IMG.replace("a.webp", "yellow.webp"), displayorder: 1, productcolor: "Haldi Yellow" };
    const q = jest.fn((query) =>
      Promise.resolve(
        query.startsWith("colors?")
          ? [{ code: "Haldi Yellow" }, { code: "Red and Yellow (Print)" }]
          : [{ ...product, productimages: [green, yellow] }]
      )
    );
    const page = await describePage("collections/haldi", q);
    expect(q).toHaveBeenCalledTimes(2);
    expect(decodeURIComponent(q.mock.calls[0][0])).toBe('colors?select=code&families=ov.{"Yellow","Orange"}');
    const products = q.mock.calls[1][0];
    expect(products).toContain("match:productsizecolors!inner(productid)");
    expect(products).toContain("&categoryid=in.(ST,RMS,KUR,");
    expect(decodeURIComponent(products)).toContain('match.color=in.("Haldi Yellow","Red and Yellow (Print)")');
    expect(products).not.toContain(" ");
    expect(page.bodyHtml).toContain('href="/product/silk-saree-k7x2m"');
    // The listed photo is the one in the page's colour, not the first one.
    expect(page.bodyHtml).toContain("/images/BC1/yellow_150.webp");
    expect(page.bodyHtml).not.toContain("/images/BC1/green_150.webp");
  });

  test("photos of a sold-out colour come after in-stock colours on product and listing pages", async () => {
    const black = IMG.replace("a.webp", "black.webp");
    const green = IMG.replace("a.webp", "green.webp");
    const stocked = {
      ...product,
      productimages: [
        { imageurl: black, displayorder: 0, productcolor: "Black" },
        { imageurl: green, displayorder: 1, productcolor: "Peacock Green" },
      ],
      productsizecolors: [
        { stock: 0, color: "Black" },
        { stock: 1, color: "Peacock Green" },
      ],
    };
    const html = renderHtml(shell, await describePage(P, rest([stocked])));
    expect(html).toContain('href="https://www.bindalscreations.com/images/BC1/green_1200.webp" fetchpriority="high"');
    const q = rest([stocked]);
    const list = await describePage("collections/sarees", q);
    expect(q.mock.calls[0][0]).toContain("productsizecolors(stock,color)");
    expect(list.bodyHtml).toContain("/images/BC1/green_150.webp");
    expect(list.bodyHtml).not.toContain("/images/BC1/black_150.webp");
  });

  test("a size collection lists its products, with size codes safely encoded", async () => {
    const q = rest();
    const page = await describePage("collections/plus-size", q);
    expect(q.mock.calls[0][0]).toContain("match:productsizecolors!inner(productid)");
    expect(decodeURIComponent(q.mock.calls[0][0])).toContain('match.size=in.("3XL|46",');
    expect(q.mock.calls[0][0]).not.toContain("|");
    expect(page.bodyHtml).toContain('href="/product/silk-saree-k7x2m"');
  });
});

describe("sitemap", () => {
  const log = jest.fn();

  test("lists static pages, every collection and every product, and nothing private", async () => {
    const q = rest([
      { public_id: "k7x2m", name: "Silk Saree" },
      { public_id: "m3n4p", name: "Other Saree with Border" },
    ]);
    const xml = await buildSitemap(q);
    expect(q.mock.calls[0][0]).toContain("select=public_id,name:display_title,");
    expect(xml).toContain("<loc>https://www.bindalscreations.com/</loc>");
    expect(xml).toContain("<loc>https://www.bindalscreations.com/customize</loc>");
    expect(xml).toContain("<loc>https://www.bindalscreations.com/collections/plus-size</loc>");
    ["jodhpuri-suits", "nehru-jackets", "coat-pant-suits"].forEach((slug) =>
      expect(xml).toContain(`<loc>https://www.bindalscreations.com/collections/${slug}</loc>`)
    );
    expect(xml).toContain("<loc>https://www.bindalscreations.com/product/other-saree-m3n4p</loc>");
    expect(xml).not.toContain("/product/BC");
    expect(xml).not.toMatch(/\/(admin|cart|checkout|account|login|search|track)/);
  });

  test("lists each product's photos at the site's own address, in display order", async () => {
    const productimages = [
      { imageurl: "https://x.supabase.co/storage/v1/object/public/mockups/BC1/b.webp", displayorder: 1 },
      { imageurl: "https://x.supabase.co/storage/v1/object/public/mockups/BC1/a.webp", displayorder: 0 },
    ];
    const xml = await buildSitemap(rest([{ public_id: "k7x2m", name: "Silk Saree", productimages }]));
    const first = xml.indexOf("<image:loc>https://www.bindalscreations.com/images/BC1/a_1200.webp</image:loc>");
    const second = xml.indexOf("<image:loc>https://www.bindalscreations.com/images/BC1/b_1200.webp</image:loc>");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
  });

  test("pages past the database's row cap", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ public_id: idFor(i), name: `Piece ${i}` }));
    const q = jest.fn().mockResolvedValueOnce(full).mockResolvedValueOnce([{ public_id: "zzzzz", name: "Last" }]);
    const xml = await buildSitemap(q);
    expect(q.mock.calls[1][0]).toContain("offset=1000");
    expect(xml).toContain(`/product/piece-999-${idFor(999)}<`);
    expect(xml).toContain("/product/last-zzzzz<");
  });

  test("an outage is a 503 and logged, never an empty sitemap", async () => {
    const down = jest.fn(() => Promise.reject(new Error("timeout")));
    const r = await sitemapResponse({ rest: down, log });
    expect(r.status).toBe(503);
    expect(r.body).not.toContain("<urlset");
    expect(log).toHaveBeenCalledWith("seo_sitemap_failed", { error: "timeout" });
  });
});

describe("renderHtml", () => {
  test("replaces the shell's head tags, fills the root and keeps the app's scripts", async () => {
    const html = renderHtml(shell, await describePage("faq", rest()));
    expect(html.match(/<title/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html.match(/name="robots"/g)).toHaveLength(1);
    expect(html).not.toContain('name="googlebot"');
    expect(html).toContain('rel="canonical" href="https://www.bindalscreations.com/faq"');
    expect(html).toMatch(/<div id="root"><div data-ssr-body/);
  });

  test("server text is hidden only by a script, so a reader without JS still sees it", async () => {
    const html = renderHtml(shell, await describePage("faq", rest()));
    expect(html).toContain('.js [data-ssr-body]{display:none}');
    expect(html).toContain('classList.add("js")');
    expect(html).not.toMatch(/<div data-ssr-body[^>]*display:\s*none/);
  });

  test("server text comes back if the app's main bundle fails to load, and only then", () => {
    const html = renderHtml(shell, { title: "T" });
    const script = html.match(/<script>(document\.documentElement[\s\S]*?)<\/script>/)[1];
    expect(html.indexOf(script)).toBeLessThan(html.indexOf("</head>") / 2);
    const root = { classList: new Set() };
    root.classList.add = (c) => Set.prototype.add.call(root.classList, c);
    root.classList.remove = (c) => Set.prototype.delete.call(root.classList, c);
    let onError;
    new Function("document", "addEventListener", script)(
      { documentElement: root },
      (type, fn, capture) => {
        expect([type, capture]).toEqual(["error", true]);
        onError = fn;
      }
    );
    expect(root.classList.has("js")).toBe(true);
    onError({ target: { tagName: "SCRIPT", src: "https://x/static/js/123.abc.chunk.js" } });
    onError({ target: { tagName: "IMG", src: "https://x/static/js/main.abc.js" } });
    expect(root.classList.has("js")).toBe(true);
    onError({ target: { tagName: "SCRIPT", src: "https://x/static/js/main.abc123.js" } });
    expect(root.classList.has("js")).toBe(false);
  });

  test("page text with $ patterns stays literal", () => {
    const html = renderHtml(shell, { title: "T", bodyHtml: "cost $& more" });
    expect(html).toContain("cost $& more");
  });

  test("structured data cannot close its script tag", () => {
    const html = renderHtml(shell, { jsonLd: [{ name: "</script><b>" }] });
    expect(html).not.toContain("</script><b>");
  });

  test("an unexpected shell is an error, not a broken page", () => {
    expect(() => renderHtml("<html></html>", { title: "T" })).toThrow(/root div/);
  });
});

describe("renderResponse", () => {
  const log = jest.fn();

  test("a good page is cached at the CDN", async () => {
    const r = await renderResponse({ path: "faq", shell, rest: rest(), log });
    expect([r.status, r.cacheControl]).toEqual([200, CACHE_RENDERED]);
  });

  test("a database outage serves the working app as 200, never a 404, and logs it", async () => {
    const down = jest.fn(() => Promise.reject(new Error("timeout")));
    const r = await renderResponse({ path: P, shell, rest: down, log });
    expect([r.status, r.cacheControl, r.html]).toEqual([200, CACHE_DEGRADED, shell]);
    expect(log).toHaveBeenCalledWith("seo_render_failed", { path: P, error: "timeout" });
  });

  test("a moved product is a cached 301 to its address, with the visitor's query string", async () => {
    const r = await renderResponse({
      path: "product/old-name-k7x2m",
      query: { utm_source: "wa", gclid: "1", tag: ["a", "b"] },
      shell,
      rest: rest(),
      log,
    });
    expect([r.status, r.cacheControl]).toEqual([301, CACHE_RENDERED]);
    expect(r.location).toBe("/product/silk-saree-k7x2m?utm_source=wa&gclid=1&tag=a&tag=b");
  });

  test("an old product address is a cached 410, and a current one carries no location", async () => {
    const gone = await renderResponse({ path: "product/BC253135", query: {}, shell, rest: rest(), log });
    expect([gone.status, gone.cacheControl, gone.location]).toEqual([410, CACHE_RENDERED, undefined]);
    expect(gone.html).toContain('id="root"');
    const ok = await renderResponse({ path: P, query: { utm_source: "wa" }, shell, rest: rest(), log });
    expect([ok.status, ok.location]).toEqual([200, undefined]);
  });

  test("a missing page is a 404 that still contains the app", async () => {
    const r = await renderResponse({ path: "nope", shell, rest: rest(), log });
    expect([r.status, r.cacheControl]).toEqual([404, CACHE_DEGRADED]);
    expect(r.html).toContain('id="root"');
  });

  test.each([
    ["product/BC253135", 410],
    ["nope", 404],
  ])("%s stays noindex and offers a search box and the category pages", async (p, status) => {
    const r = await renderResponse({ path: p, query: {}, shell, rest: rest(), log });
    expect(r.status).toBe(status);
    expect(r.html).toContain('<meta data-ssr name="robots" content="noindex"/>');
    expect(r.html).toContain('<form action="/search" method="get" role="search">');
    expect(r.html).toContain('name="q"');
    for (const { to, label } of CATEGORY_LINKS) {
      expect(r.html).toContain(`<li><a href="${to}">${label}</a></li>`);
    }
    expect(r.html).toContain('<li><a href="/shop">Shop all products</a></li>');
  });
});
