// What each public URL means to a crawler: title, text, links and structured data.
// Content comes from the same modules the React pages use, so the two cannot drift apart.

import { COLLECTIONS, WEDDING_FUNCTION_SLUGS, getCollection, segmentsFilter, collectionDescription } from "../storefront/lib/collections";
import {
  CATEGORY_RAILS,
  IN_STOCK_COLUMN,
  IN_STOCK_EMBED,
  POOL_COLUMNS,
  POOL_PAGE,
  planHomeRails,
  railHref,
} from "../storefront/lib/homeRails";
import { gridRead, productRead } from "../storefront/lib/earlyReads";
import { istDayKey } from "../storefront/lib/productOrder";
import {
  CATEGORY_LINKS,
  GOOGLE_MAPS_URL,
  NAV_LINKS,
  SHOP_ADDRESS,
  STORE_LATITUDE,
  STORE_LONGITUDE,
} from "../storefront/lib/siteConfig";
import { PRODUCT_PHOTO_WIDTH, imageUrl } from "../storefront/lib/imageVariant";
import { stripMarkdown } from "../storefront/lib/productText";
import { parseProductParam, productPath } from "../storefront/lib/productPath";
import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  SHOP_DESCRIPTION,
  SHOP_TITLE,
  productImageAlt,
  productMetaDescription,
} from "../storefront/lib/seoText";
import { categoryGroup, rankSimilar } from "../storefront/lib/similarProducts";
import { FIRST_CARDS, listScreenHtml, productScreenHtml } from "./firstScreen";
import { homeHeroHtml } from "./homeHero";
import { ABOUT } from "../storefront/pages/aboutContent";
import { CUSTOMIZE } from "../storefront/pages/customizeContent";
import { FAQ_ITEMS } from "../storefront/pages/faqContent";
import { SIZE_GUIDES } from "../storefront/pages/sizeGuideContent";
import { PRIVACY, RETURNS, SHIPPING, TERMS } from "../storefront/pages/policies/policyContent";
import {
  ALL_PRODUCTS_DESCRIPTION,
  ALL_PRODUCTS_PAGE,
  ALL_PRODUCTS_TITLE,
} from "../storefront/pages/allProductsContent";
import { DELIVERY_ESTIMATE, RETURNS_BADGE } from "../storefront/lib/deliveryEstimate";
import { compareSizes, formatSize } from "../storefront/lib/sizes";
import { isSoldOut, orderImagesByColour, orderImagesByStock } from "../storefront/lib/stock";
import { isPlainList } from "../storefront/hooks/shopUrlState";
import { FREE_SHIPPING_THRESHOLD } from "../storefront/lib/freeShipping";
import { categoryAudience } from "./audience";
import { SITE_NAME, SITE_URL, esc } from "./html";

const LISTED_PRODUCTS = 48;
const LIST_FIELDS =
  "public_id,productid,name:display_title,retailprice,fabric,productimages(imageurl,displayorder,productcolor),productsizecolors(stock,color)";
// The same pool the product page's "More like this" ranks.
const SIMILAR_CANDIDATES = 200;
const SIMILAR_FIELDS = `${LIST_FIELDS},categoryid`;

// States only what /policies/returns says: 7 days from delivery, sent back at the customer's cost or
// brought to the shop, item price refunded (store credit is the customer's option, not the rule).
const RETURN_POLICY = {
  "@type": "MerchantReturnPolicy",
  applicableCountry: "IN",
  returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
  merchantReturnDays: 7,
  returnMethod: ["https://schema.org/ReturnByMail", "https://schema.org/ReturnInStore"],
  returnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
  refundType: "https://schema.org/FullRefund",
  merchantReturnLink: `${SITE_URL}/policies/returns`,
};

// Only the free-delivery rule: below the threshold the fee is a live courier quote, so no fixed
// rate can be stated (Google treats shippingRate as optional). The database's order check enforces
// the same threshold.
const SHIPPING_SERVICE = {
  "@type": "ShippingService",
  name: "Delivery across India",
  fulfillmentType: "https://schema.org/FulfillmentTypeDelivery",
  shippingConditions: {
    "@type": "ShippingConditions",
    shippingDestination: { "@type": "DefinedRegion", addressCountry: "IN" },
    orderValue: { "@type": "MonetaryAmount", minValue: FREE_SHIPPING_THRESHOLD, currency: "INR" },
    shippingRate: { "@type": "MonetaryAmount", value: 0, currency: "INR" },
  },
};

const STORE_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "ClothingStore",
  "@id": `${SITE_URL}/#store`,
  name: SITE_NAME,
  legalName: "Bindals Creation",
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/logo512.png`,
  image: [`${SITE_URL}/store/store-front.webp`, `${SITE_URL}/store/store-interior.webp`],
  telephone: "+919810873280",
  email: "bindalscreations@gmail.com",
  foundingDate: "2017",
  address: {
    "@type": "PostalAddress",
    streetAddress: "58 Sihani Gate Market, Near Durga Bhabhi Chowk",
    addressLocality: "Ghaziabad",
    addressRegion: "Uttar Pradesh",
    postalCode: "201001",
    addressCountry: "IN",
  },
  geo: { "@type": "GeoCoordinates", latitude: STORE_LATITUDE, longitude: STORE_LONGITUDE },
  hasMap: GOOGLE_MAPS_URL,
  openingHoursSpecification: {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    opens: "10:00",
    closes: "20:30",
  },
  sameAs: ["https://instagram.com/bindals_creation_shop", GOOGLE_MAPS_URL],
  hasMerchantReturnPolicy: RETURN_POLICY,
  hasShippingService: SHIPPING_SERVICE,
};

const breadcrumbs = (...crumbs) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map(([name, path], i) => ({
    "@type": "ListItem",
    position: i + 1,
    name,
    item: `${SITE_URL}${path}`,
  })),
});

const paragraphs = (items) => items.map((text) => `<p>${esc(text)}</p>`).join("");
const link = (to, label) => `<a href="${esc(to)}">${esc(label)}</a>`;

// The app adds a link's label after the answer text, so the server does too.
const faqAnswerHtml = (f) => (f.link ? `${esc(f.a)} ${link(f.link.to, f.link.label)}.` : esc(f.a));
const faqAnswerText = (f) => (f.link ? `${f.a} ${f.link.label}.` : f.a);

// Same order as the app: displayorder, then photos of in-stock colours first.
const sortedImages = (product) =>
  orderImagesByStock(
    [...(product.productimages || [])].sort((a, b) => (a.displayorder ?? 0) - (b.displayorder ?? 0)),
    product.productsizecolors
  );

// `colours`: on a colour collection, a photo in one of its codes comes first, as on the app's cards.
function firstImage(product, width, colours = null) {
  const [first] = orderImagesByColour(sortedImages(product), colours);
  return first ? imageUrl(first.imageurl, { width }) : null;
}

const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

function productList(products, colours = null) {
  if (!products.length) return "";
  const cards = products.map((p) => {
    const src = firstImage(p, 150, colours);
    const alt = productImageAlt(p.name, orderImagesByColour(sortedImages(p), colours)[0]?.productcolor);
    const img = src ? `<img src="${esc(src)}" alt="${esc(alt)}" width="150" loading="lazy"/>` : "";
    return `<li><a href="${esc(productPath(p))}">${img}${esc(p.name)}</a> ${esc(rupees(p.retailprice))}</li>`;
  });
  return `<ul>${cards.join("")}</ul>`;
}

// A phone shows the grid two cards to a row, and the largest thing on screen is one of the first two
// photos. The app only asks for them after its code and two database queries, so the page names them
// up front. Width 600 is what ProductCard asks for, so the browser reuses the download.
const GRID_PRELOADS = 2;
const GRID_PHOTO_WIDTH = 600;
const gridPreloads = (products, colours = null) =>
  products
    .slice(0, GRID_PRELOADS)
    .map((p) => firstImage(p, GRID_PHOTO_WIDTH, colours))
    .filter(Boolean)
    .map((href) => ({ href }));

// What productScreenHtml and listScreenHtml draw for a photo, or null without one.
const screenPhoto = (img, name, width, position, total) =>
  img && {
    src: imageUrl(img.imageurl, { width }),
    blurSrc: imageUrl(img.imageurl, { width: 150 }),
    alt: productImageAlt(name, img.productcolor, position, total),
  };

// Only for a list the app will show in this same order, with nothing filtered or sorted by the address.
function listScreen(title, products, search, colours = null) {
  if (!products.length || !isPlainList(new URLSearchParams(search))) return "";
  const cards = products.slice(0, FIRST_CARDS).map((p) => {
    const images = orderImagesByColour(sortedImages(p), colours);
    const name = p.name.replace(/-/g, " ");
    return {
      href: productPath(p),
      name,
      photo: screenPhoto(images[0], name, GRID_PHOTO_WIDTH, 1, images.length),
      price: rupees(p.retailprice),
      fabric: p.fabric,
      soldOut: isSoldOut(p.productsizecolors),
    };
  });
  return listScreenHtml({ title, cards });
}

const itemList = (products) => ({
  "@context": "https://schema.org",
  "@type": "ItemList",
  itemListElement: products.map((p, i) => ({
    "@type": "ListItem",
    position: i + 1,
    url: `${SITE_URL}${productPath(p)}`,
    name: p.name,
  })),
});

// Plain links and facts on every page: crawlers that skip JS find the rest of the site from here.
function frame(main) {
  const nav = NAV_LINKS.map((l) => link(l.to, l.label)).join(" · ");
  const more = [
    ["/about", "About"],
    ["/contact", "Contact"],
    ["/faq", "FAQ"],
    ["/size-guide", "Size guide"],
    ["/all-products", ALL_PRODUCTS_TITLE],
    ["/collections", "Collections"],
    ["/policies/shipping", "Shipping"],
    ["/policies/returns", "Returns"],
    ["/policies/privacy", "Privacy"],
    ["/policies/terms", "Terms"],
  ]
    .map(([to, label]) => link(to, label))
    .join(" · ");
  return (
    `<div data-ssr-body style="max-width:72rem;margin:0 auto;padding:1rem;font-family:sans-serif">` +
    `<header>${link("/", SITE_NAME)}<nav>${nav}</nav></header>` +
    `<main>${main}</main>` +
    `<footer><p>${more}</p><p>${esc(SHOP_ADDRESS)} · +91 98108 73280 · 10 AM–8:30 PM, usually closed Tuesdays</p></footer>` +
    `</div>`
  );
}

// seoTitle: some pages name themselves differently in the tab than in the heading. Matches the app.
const staticPage = (path, title, description, main, jsonLd = [], seoTitle = title) => ({
  status: 200,
  title: seoTitle,
  description,
  canonical: path,
  bodyHtml: frame(`<h1>${esc(title)}</h1>${main}`),
  jsonLd,
});

const policyPage = (path, title, description, sections) =>
  staticPage(
    path,
    title,
    description,
    sections.map((s) => `<h2>${esc(s.heading)}</h2>${paragraphs(s.body)}`).join("")
  );

const STATIC_PAGES = {
  "/faq": () =>
    staticPage(
      "/faq",
      "Frequently Asked Questions",
      "Answers to common questions about delivery, exchanges, payments, sizing, and visiting Bindal's Creation.",
      FAQ_ITEMS.map((f) => `<h2>${esc(f.q)}</h2><p>${faqAnswerHtml(f)}</p>`).join(""),
      [
        {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: FAQ_ITEMS.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: faqAnswerText(f) },
          })),
        },
      ],
      "FAQ"
    ),
  "/about": () =>
    staticPage(
      "/about",
      ABOUT.title,
      "The story behind Bindal's Creation, a family-run ethnic wear shop in Ghaziabad.",
      `<p>${esc(ABOUT.lede)}</p>${paragraphs(ABOUT.story)}<h2>${esc(ABOUT.craftsmanship.title)}</h2>${paragraphs(ABOUT.craftsmanship.body)}`,
      [STORE_JSON_LD],
      "About"
    ),
  "/customize": () =>
    staticPage(
      "/customize",
      CUSTOMIZE.title,
      "Seen a lehenga, saree or sherwani you love? Send us the photo and our in-house tailors in Ghaziabad will make it in your size. Get a quote on WhatsApp.",
      `<p lang="hi-Latn">${esc(CUSTOMIZE.hinglish)}</p><p>${esc(CUSTOMIZE.lede)}</p>` +
        `<p>Made for every function: ${esc(CUSTOMIZE.occasions.join(" · "))}</p><p>${esc(CUSTOMIZE.pitch)}</p>` +
        CUSTOMIZE.makes.map((m) => `<h2>${esc(m.group)}</h2><p>${esc(m.items.join(", "))}</p>`).join("") +
        `<h2>How it works</h2><ol>${CUSTOMIZE.steps.map((s) => `<li>${esc(s.title)}: ${esc(s.desc)}</li>`).join("")}</ol>` +
        `<ul>${CUSTOMIZE.facts.map((f) => `<li>${esc(f.value)}: ${esc(f.label)}</li>`).join("")}</ul>`,
      [],
      "Custom Tailoring"
    ),
  "/contact": () =>
    staticPage(
      "/contact",
      "Visit Us",
      "Visit Bindal's Creation at 58 Sihani Gate Market, Near Durga Bhabhi Chowk, Ghaziabad. Call or WhatsApp us 10 AM–8:30 PM (usually closed Tuesdays).",
      `<p>${esc(SHOP_ADDRESS)}</p><p><a href="tel:+919810873280">+91 98108 73280</a></p><p><a href="mailto:bindalscreations@gmail.com">bindalscreations@gmail.com</a></p>`,
      [STORE_JSON_LD],
      "Contact & Store"
    ),
  "/size-guide": () =>
    staticPage(
      "/size-guide",
      "Size Guide",
      "How to measure and choose the right size at Bindal's Creation. Unsure? Message us on WhatsApp.",
      Object.values(SIZE_GUIDES)
        .map(
          (g) =>
            `<h2>${esc(g.label)}</h2>` +
            paragraphs(g.intro) +
            `<table><thead><tr><th>Size</th><th>${esc(g.column)}</th></tr></thead><tbody>${g.chart
              .map((s) => `<tr><td>${esc(s.size)}</td><td>${esc(s.fits)}</td></tr>`)
              .join("")}</tbody></table>`
        )
        .join("")
    ),
  "/policies/shipping": () =>
    policyPage("/policies/shipping", "Shipping Policy", "How and when Bindal's Creation dispatches and delivers orders.", SHIPPING),
  "/policies/returns": () =>
    policyPage(
      "/policies/returns",
      "Returns & Exchange",
      "Returns within 7 days of delivery, damaged or wrong items within 48 hours, and 7-day in-store exchange.",
      RETURNS
    ),
  "/policies/privacy": () =>
    policyPage("/policies/privacy", "Privacy Policy", "How Bindal's Creation handles your personal information.", PRIVACY),
  "/policies/terms": () =>
    policyPage("/policies/terms", "Terms of Service", "The terms governing use of the Bindal's Creation website and orders.", TERMS),
  "/collections": () =>
    staticPage(
      "/collections",
      "Collections",
      "Browse Bindal's Creation collections: sarees, lehengas, suits, kurtis, gowns and men's ethnic wear.",
      `<ul>${COLLECTIONS.map((c) => `<li>${link(`/collections/${c.slug}`, c.title)}${c.subtitle ? `: ${esc(c.subtitle)}` : ""}</li>`).join("")}</ul>`
    ),
};

export const STATIC_PATHS = Object.keys(STATIC_PAGES);

// The app's BrowseOptions, without styling: a search box (a plain GET to the app's search page) and
// the header's category pages.
const BROWSE_HTML =
  `<form action="/search" method="get" role="search"><label>Search products <input type="search" name="q"></label> ` +
  `<button type="submit">Search</button></form>` +
  `<p>Or browse:</p><ul>${CATEGORY_LINKS.map((l) => `<li>${link(l.to, l.label)}</li>`).join("")}` +
  `<li>${link("/shop", "Shop all products")}</li></ul>`;

const NOT_FOUND = {
  status: 404,
  title: "Page not found",
  noindex: true,
  bodyHtml: frame(`<h1>Page not found</h1>${BROWSE_HTML}`),
};

// Product addresses that used the product code: gone for good, so search engines drop them sooner
// than they would a 404.
const GONE = {
  status: 410,
  title: "Page no longer available",
  noindex: true,
  bodyHtml: frame(`<h1>Page no longer available</h1>${BROWSE_HTML}`),
};

// The same rails the app shows, picked by the same planHomeRails for the same day.
async function homePage(rest) {
  const inStock = `&${IN_STOCK_COLUMN}=gt.0`;
  const pool = [];
  for (let offset = 0; ; offset += POOL_PAGE) {
    const page = await rest(
      `products?select=${POOL_COLUMNS.replace(/ /g, "")}${inStock}&order=productid&limit=${POOL_PAGE}&offset=${offset}`
    );
    pool.push(...page);
    if (page.length < POOL_PAGE) break;
  }
  const plan = planHomeRails(pool, istDayKey());
  const ids = [...plan.curated, ...plan.newArrivals, ...plan.rails.flat()];
  const rows = ids.length
    ? await rest(`products?select=${LIST_FIELDS},${IN_STOCK_EMBED}${inStock}&productid=in.(${ids.join(",")})`)
    : [];
  const byId = new Map(rows.map((p) => [p.productid, p]));
  const pick = (list) => list.map((id) => byId.get(id)).filter(Boolean);
  const curated = getCollection("diwali");
  const rails = [
    `<h2>${link(`/collections/${curated.slug}`, curated.title)}</h2>${productList(pick(plan.curated))}`,
    `<h2>${link("/shop", "New Arrivals")}</h2>${productList(pick(plan.newArrivals))}`,
    ...CATEGORY_RAILS.map(
      (rail, i) => `<h2>${link(railHref(rail), rail.title)}</h2>${productList(pick(plan.rails[i]))}`
    ),
  ].join("");
  const collections = COLLECTIONS.map((c) => `<li>${link(`/collections/${c.slug}`, c.title)}</li>`).join("");
  return {
    status: 200,
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    canonical: "/",
    bodyHtml: homeHeroHtml() + frame(
      `<h1>Bindal's Creation: handpicked Indian ethnic wear and custom tailoring</h1>` +
        `<p>${esc(ABOUT.lede)}</p><ul>${collections}</ul>${rails}`
    ),
    jsonLd: [
      STORE_JSON_LD,
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: SITE_NAME,
        alternateName: ["Bindals Creation", "Bindal's Creations"],
        url: `${SITE_URL}/`,
      },
    ],
  };
}

async function shopPage(search, rest) {
  const products = await rest(
    `products?select=${LIST_FIELDS}&order=added_seq.desc&limit=${LISTED_PRODUCTS}`
  );
  const firstScreen = listScreen("Shop", products, search);
  return {
    status: 200,
    title: SHOP_TITLE,
    description: SHOP_DESCRIPTION,
    canonical: "/shop",
    preloadImages: gridPreloads(products),
    earlyRead: gridRead(),
    fontsWait: Boolean(firstScreen),
    bodyHtml: firstScreen + frame(`<h1>Shop</h1>${productList(products)}`),
    jsonLd: [itemList(products)],
  };
}

async function allProductsPage(rest) {
  const products = [];
  for (let offset = 0; ; offset += ALL_PRODUCTS_PAGE) {
    const rows = await rest(
      `products?select=public_id,name:display_title&order=added_seq.desc&limit=${ALL_PRODUCTS_PAGE}&offset=${offset}`
    );
    products.push(...rows);
    if (rows.length < ALL_PRODUCTS_PAGE) break;
  }
  const links = products
    .map((p) => `<li><a href="${esc(productPath(p))}">${esc(p.name)}</a></li>`)
    .join("");
  return {
    status: 200,
    title: ALL_PRODUCTS_TITLE,
    description: ALL_PRODUCTS_DESCRIPTION,
    canonical: "/all-products",
    bodyHtml: frame(
      `<h1>${esc(ALL_PRODUCTS_TITLE)}</h1><p>${esc(ALL_PRODUCTS_DESCRIPTION)}</p><ul>${links}</ul>`
    ),
    jsonLd: [breadcrumbs(["Home", "/"], [ALL_PRODUCTS_TITLE, "/all-products"])],
  };
}

// PostgREST `in` list of quoted values: size and colour codes hold "|", spaces and brackets.
function quotedList(values) {
  return encodeURIComponent(values.map((v) => `"${v}"`).join(","));
}

// `colorCodes` limits a category collection with `colors` to variants in those codes
// (see colorCodesForCollection), matched the way the shop page does.
function collectionQuery(collection, extraSelect = "", colorCodes = null) {
  const select = `select=${LIST_FIELDS}${extraSelect}`;
  if (collection.productIds) return `${select}&productid=in.(${collection.productIds.join(",")})`;
  if (collection.categoryIds && colorCodes)
    return (
      `${select},match:productsizecolors!inner(productid)` +
      `&categoryid=in.(${collection.categoryIds.join(",")})&match.color=in.(${quotedList(colorCodes)})`
    );
  if (collection.categoryIds) return `${select}&categoryid=in.(${collection.categoryIds.join(",")})`;
  if (collection.segments) return `${select}&or=(${segmentsFilter(collection.segments)})`;
  // Size lives on variant rows, so this matches them the way the shop page does.
  return `${select},match:productsizecolors!inner(productid)&match.size=in.(${quotedList(collection.sizes)})`;
}

// Variants store colour codes; a code can belong to several families, so this asks which codes
// list any of the collection's families, as the shop page's colour filter does.
async function colorCodesForCollection(collection, rest) {
  if (!collection.colors) return null;
  const families = encodeURIComponent(`{${collection.colors.map((f) => `"${f}"`).join(",")}}`);
  const rows = await rest(`colors?select=code&families=ov.${families}`);
  return rows.map((r) => r.code);
}

// The app lists these collections newest first, the same order as the query below.
const newestFirstInApp = (collection) =>
  !collection.productIds && !collection.segments && !WEDDING_FUNCTION_SLUGS.includes(collection.slug);

// Only for descriptions that show a price.
async function lowestPrice(collection, rest) {
  if (!collection.description.includes("{from}")) return null;
  const rows = await rest(
    `products?${collectionQuery(collection, `,${IN_STOCK_EMBED}`)}&${IN_STOCK_COLUMN}=gt.0&order=retailprice.asc&limit=1`
  );
  return rows[0]?.retailprice ?? null;
}

async function collectionPage(slug, search, rest) {
  const collection = getCollection(slug);
  if (!collection) return NOT_FOUND;
  const path = `/collections/${slug}`;
  const colorCodes = await colorCodesForCollection(collection, rest);
  const [products, fromPrice] = await Promise.all([
    rest(`products?${collectionQuery(collection, "", colorCodes)}&order=added_seq.desc&limit=${LISTED_PRODUCTS}`),
    lowestPrice(collection, rest),
  ]);
  const firstScreen = newestFirstInApp(collection) ? listScreen(collection.title, products, search, colorCodes) : "";
  return {
    status: 200,
    title: collection.seoTitle,
    description: collectionDescription(collection, fromPrice),
    canonical: path,
    // Curated and wedding pages order their grid differently from this list (see CollectionPage).
    preloadImages: newestFirstInApp(collection) ? gridPreloads(products, colorCodes) : [],
    // Size and colour pages read their filter options first, so their list request is not known here.
    earlyRead: newestFirstInApp(collection) && collection.categoryIds && !collection.colors && !collection.sizes
      ? gridRead(collection.categoryIds)
      : null,
    fontsWait: Boolean(firstScreen),
    bodyHtml: firstScreen + frame(`<h1>${esc(collection.title)}</h1>${productList(products, colorCodes)}`),
    jsonLd: [
      breadcrumbs(["Home", "/"], ["Collections", "/collections"], [collection.title, path]),
      ...(products.length ? [itemList(products)] : []),
    ],
  };
}

// `search` is the request's query string ("" or "?…"), kept when the address moves.
async function productPage(param, search, rest) {
  const parsed = parseProductParam(param);
  if (parsed.kind === "legacy") return GONE;
  if (parsed.kind !== "id") return NOT_FOUND;
  const rows = await rest(
    `products?public_id=eq.${parsed.publicId}&select=public_id,productid,name:display_title,description,retailprice,` +
      `fabric,categoryid,categories(name),productimages(imageurl,displayorder,productcolor),productsizecolors(stock,color,size)`
  );
  const product = rows[0];
  if (!product) return NOT_FOUND;

  const path = productPath(product);
  // Compared before lower-casing, so an upper-case address also moves to the one canonical form.
  if (param !== path.slice("/product/".length)) return { status: 301, location: `${path}${search}` };
  const text = stripMarkdown(product.description);
  const category = product.categories?.name;
  const price = Number(product.retailprice);
  const inStock = (product.productsizecolors || []).some((v) => Number(v.stock) > 0);
  const images = sortedImages(product);
  const image = firstImage(product, PRODUCT_PHOTO_WIDTH);
  const description = productMetaDescription({ name: product.name, text, price });
  const colours = [...new Set((product.productsizecolors || []).map((v) => v.color).filter(Boolean))];
  // The product page's Details sizes: in-stock variants only.
  const sizes = [
    ...new Set((product.productsizecolors || []).filter((v) => Number(v.stock) > 0).map((v) => v.size).filter(Boolean)),
  ]
    .sort(compareSizes)
    .map(formatSize);
  const { gender, ageGroup } = categoryAudience(product.categoryid);
  const group = categoryGroup(product.categoryid);
  const similar = product.categoryid
    ? rankSimilar(
        product,
        colours,
        await rest(
          `products?select=${SIMILAR_FIELDS}&categoryid=in.(${(group?.categoryIds ?? [product.categoryid]).join(",")})` +
            `&productid=neq.${product.productid}&order=added_seq.desc&limit=${SIMILAR_CANDIDATES}`
        )
      )
    : [];
  const facts = [
    category && `Category: ${category}`,
    product.fabric && `Fabric: ${product.fabric}`,
    sizes.length > 0 && `Sizes: ${sizes.join(", ")}`,
    `Price: ${rupees(price)}`,
    inStock ? "In stock" : "Sold out",
  ].filter(Boolean);
  // The product page's delivery line and returns badge, which it shows on the same terms.
  const service = [inStock && DELIVERY_ESTIMATE, RETURNS_BADGE].filter(Boolean).join(" · ");

  const firstScreen = image
    ? productScreenHtml({
        backTo: group ? `/collections/${group.slug}` : "/shop",
        backLabel: group ? group.title : "Shop",
        photo: screenPhoto(images[0], product.name, PRODUCT_PHOTO_WIDTH, 1, images.length),
        photoCount: images.length,
        name: product.name,
        price: rupees(price),
        soldOut: isSoldOut(product.productsizecolors),
      })
    : "";

  return {
    status: 200,
    title: product.name,
    description,
    canonical: path,
    type: "product",
    image,
    preloadImages: image ? [{ href: image }] : [],
    earlyRead: productRead(product.public_id),
    fontsWait: Boolean(firstScreen),
    bodyHtml: firstScreen + frame(
      link(group ? `/collections/${group.slug}` : "/shop", group ? group.title : "Shop") +
        `<h1>${esc(product.name)}</h1>` +
        images
          .map((img, i) => {
            const alt = productImageAlt(product.name, img.productcolor, i + 1, images.length);
            // Lazy: the app hides this text, and a hidden lazy image is never fetched. Crawlers still read src.
            const src = imageUrl(img.imageurl, { width: PRODUCT_PHOTO_WIDTH });
            return `<img src="${esc(src)}" alt="${esc(alt)}" width="600" loading="lazy"/>`;
          })
          .join("") +
        `<ul>${facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` +
        `<p>${esc(service)}</p>` +
        (text ? `<p>${esc(text)}</p>` : "") +
        (similar.length
          ? `<h2>More like this</h2>${productList(similar)}` +
            (group ? link(`/collections/${group.slug}`, `View all ${group.title}`) : "")
          : "")
    ),
    jsonLd: [
      breadcrumbs(
        ["Home", "/"],
        group ? [group.title, `/collections/${group.slug}`] : ["Shop", "/shop"],
        [product.name, path]
      ),
      {
        "@context": "https://schema.org",
        "@type": "Product",
        name: product.name,
        image: images.length ? images.map((img) => imageUrl(img.imageurl, { width: 1200 })) : undefined,
        description: text || description,
        color: colours.length === 1 ? colours[0] : undefined,
        size: sizes.length > 1 ? sizes : sizes[0],
        audience:
          gender || ageGroup
            ? { "@type": "PeopleAudience", suggestedGender: gender, suggestedAgeGroup: ageGroup }
            : undefined,
        sku: product.public_id,
        category: category || undefined,
        material: product.fabric || undefined,
        brand: { "@type": "Brand", name: SITE_NAME },
        offers: {
          "@type": "Offer",
          url: `${SITE_URL}${path}`,
          price,
          priceCurrency: "INR",
          itemCondition: "https://schema.org/NewCondition",
          availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          seller: { "@id": `${SITE_URL}/#store`, name: SITE_NAME },
          hasMerchantReturnPolicy: RETURN_POLICY,
        },
      },
    ],
  };
}

// `rest(query)` runs a PostgREST query as the anonymous storefront, so RLS decides what is public.
// It throws on failure: an outage must not look like a missing page, which would drop it from Google.
export async function describePage(rawPath, rest, search = "") {
  const path = `/${rawPath}`.replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1");
  if (path === "/") return homePage(rest);
  if (path === "/shop") return shopPage(search, rest);
  if (path === "/all-products") return allProductsPage(rest);
  if (STATIC_PAGES[path]) return STATIC_PAGES[path]();
  const collection = path.match(/^\/collections\/([^/]+)$/);
  if (collection) return collectionPage(collection[1], search, rest);
  const product = path.match(/^\/product\/([^/]+)$/);
  if (product) return productPage(product[1], search, rest);
  return NOT_FOUND;
}
