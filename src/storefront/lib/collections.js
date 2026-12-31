// PLACEHOLDER collections — owner to curate slugs/titles/membership.
// A collection resolves by explicit productIds when given, else by categoryIds,
// and/or by variant sizes, or by price-banded category segments. A category
// collection can also be limited to colour families (`colors`).
// Category ids come from the `categories` table (see /shop filters).

// Diwali 2026 (8 Nov): provisional 50 picked by TypeSafe Jev for festive wear
// from in-stock products with photos, balanced across categories
// (scripts/jev/diwali_shortlist.py, 2026-10-13). Owner swaps the list using
// tasks/diwali-pick-sheet.html. Order here is the display order.
const DIWALI_PRODUCT_IDS = [
  "BC252742", "BC252736", "BC25743", "BC252745", "BC252692", "BC253019",
  "BC252723", "BC252746", "BC252691", "BC252699", "BC252703", "BC252089",
  "BC252083", "BC251262", "BC251259", "BC252092", "BC253160", "BC251799",
  "BC252088", "BC251243", "BC251245", "BC252090", "BC252426", "BC251981",
  "BC25742", "BC251584", "BC252434", "BC251372", "BC251241", "BC252432",
  "BC251460", "BC252402", "BC251391", "BC25884", "BC252394", "BC25074",
  "BC251381", "BC25073", "BC25082", "BC251159", "BC251166", "BC25810",
  "BC25014", "BC251182", "BC25811", "BC251149", "BC251054", "BC251109",
  "BC25018", "BC25779",
];

// `{from}` in a description becomes the lowest price in stock (see collectionDescription).
export const COLLECTIONS = [
  {
    slug: "diwali",
    title: "Shaadi Shimmer",
    subtitle: "Handpicked festive pieces for the wedding season",
    seoTitle: "Wedding Season Ethnic Wear",
    description: "Handpicked sarees, lehengas, suits and more for the wedding season, from Bindal's Creation in Ghaziabad. Shop online or visit our store at Sihani Gate Market.",
    productIds: DIWALI_PRODUCT_IDS,
  },
  // Header category pages. Raw categories are grouped into the few labels
  // shoppers look for (2026-10-13 meeting: fewer, cleaner categories).
  // "Suit (3 Pc)" is left out of Men: it mixes men's coat-pant suits with
  // women's kurta suits.
  { slug: "sarees", title: "Sarees", subtitle: "Handpicked sarees for every celebration", seoTitle: "Sarees in Ghaziabad", description: "Handpicked sarees for every celebration from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.", categoryIds: ["SA"] },
  { slug: "lehengas", title: "Lehengas", subtitle: "Festive and bridal lehengas", seoTitle: "Bridal & Festive Lehengas in Ghaziabad", description: "Festive and bridal lehengas from Bindal's Creation, Ghaziabad. Shop online or visit our store. Our in-house tailors can also make a lehenga from your photo.", categoryIds: ["LE"] },
  { slug: "suits", title: "Suits", subtitle: "Suits and readymade suits", seoTitle: "Women's Suits in Ghaziabad", description: "Suits and readymade suits from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.", categoryIds: ["ST", "RMS"] },
  // "Short Kurta" (SK) is men's wear despite the name, so it sits under Men.
  { slug: "kurtis", title: "Kurtis", subtitle: "Everyday to festive kurtis", seoTitle: "Kurtis in Ghaziabad", description: "Everyday to festive kurtis from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.", categoryIds: ["KUR"] },
  { slug: "gowns", title: "Gowns & Dresses", subtitle: "Gowns and dresses for every occasion", seoTitle: "Ethnic Gowns & Dresses in Ghaziabad", description: "Gowns and dresses for every occasion from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.", categoryIds: ["GWN", "DRS"] },
  {
    slug: "men",
    title: "Men",
    subtitle: "Sherwanis, kurtas, jackets, suits and shirts",
    seoTitle: "Handpicked Sherwanis, Jodhpuri Suits & Kurtas for Men",
    description: "Each design chosen by us: sherwanis, Jodhpuri suits, kurta pajamas, Nehru jackets and shirts for men{from}. Shop online or visit us in Ghaziabad.",
    categoryIds: ["SW", "KP", "SK", "NHJ", "IW", "SJ-2P", "SJ-3P", "S2P", "S3P", "S5P", "BLZ", "SHT", "T-SHT", "FRMP", "PNT"],
  },
  // Every child category, so kids' products show here as their photos are
  // approved (owner 2026-11-06). Only kurta pajamas had photos at launch.
  {
    slug: "kids",
    title: "Kids",
    subtitle: "Kurta pajamas, sherwanis and suits for boys",
    seoTitle: "Kids' Ethnic Wear in Ghaziabad",
    description: "Kurta pajamas, sherwanis, Indo-western outfits and suits for boys from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.",
    categoryIds: ["C-KP", "C-SW", "C-IW", "C-S3P", "C-S5P"],
  },
  // Wedding and Festive hidden until curated (owner 2026-10-25): with no
  // membership they only showed "coming soon".
  // Owner ask (2026-10-20): everyday cord sets, shirts and kids' wear. Kurtis
  // are included because they are the main everyday women's piece; without
  // them the page is almost all men's shirts. Kids has its own collection
  // above. Kept after Kurtis and Men so those stay the
  // "More like this" group for kurtis and shirts (first match wins).
  {
    slug: "everyday",
    title: "Everyday",
    subtitle: "Cord sets, kurtis, shirts and tops for daily wear",
    seoTitle: "Everyday Kurtis, Cord Sets & Shirts",
    description: "Cord sets, kurtis, shirts and tops for daily wear from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.",
    categoryIds: ["CRD", "KUR", "SHT", "T-SHT", "TOP"],
  },
  // Men's home rails. Both are also in Men, which stays first above.
  { slug: "sherwani", title: "Sherwani", subtitle: "Sherwanis for weddings and celebrations", seoTitle: "Wedding Sherwanis, Handpicked for Groom & Family", description: "Each design chosen by us. Sherwanis for the groom and family{from}, or have one made by our in-house tailors. Shop online or visit us in Ghaziabad.", categoryIds: ["SW"] },
  { slug: "kurta-pajama", title: "Kurta Pajama", subtitle: "Kurta pajama sets for festive days", seoTitle: "Men's Kurta Pajama in Ghaziabad", description: "Kurta pajama sets for festive days from Bindal's Creation, Ghaziabad. Shop online or visit our store at Sihani Gate Market.", categoryIds: ["KP"] },
  // Men's search pages for the non-brand searches Google already shows the
  // shop for (Search Console, 2026-12-05): Jodhpuri suits, Nehru jackets
  // (sadri, jawahar) and coat pant suits (names owner OK 2026-12-06). After
  // Men, which stays the "More like this" group for every category it holds.
  { slug: "jodhpuri-suits", title: "Jodhpuri Suits", subtitle: "Bandhgala suits in 2 and 3 piece sets", seoTitle: "Handpicked Jodhpuri Suits for Men, 2 & 3 Piece", description: "Each design chosen by us. 2 and 3 piece Jodhpuri (bandhgala) suits for men{from}. Shop online or visit us in Ghaziabad.", categoryIds: ["SJ-2P", "SJ-3P"] },
  { slug: "nehru-jackets", title: "Nehru Jackets", subtitle: "Sadri and Jawahar jackets for men", seoTitle: "Nehru Jackets for Men: Velvet, 4 Pocket & More", description: "Each design chosen by us. Nehru jackets (sadri, Jawahar jackets) for men{from}. Shop online or visit us in Ghaziabad.", categoryIds: ["NHJ"] },
  { slug: "coat-pant-suits", title: "Coat Pant Suits", subtitle: "2, 3 and 5 piece suits for men", seoTitle: "Coat Pant for Men: 2, 3 & 5 Piece Suits", description: "Each design chosen by us. Coat pant suits for men in 2, 3 and 5 piece sets{from}. Shop online or visit us in Ghaziabad.", categoryIds: ["S2P", "S3P", "S5P"] },
  // "Japanese" is the fabric. New suits in it join by themselves once they have a photo.
  {
    slug: "japanese-suits",
    title: "Japanese Suits",
    subtitle: "Japanese fabric coat pant and Jodhpuri suits",
    seoTitle: "Japanese Suits & Coat Pant for Men: 2 & 3 Piece",
    description: "Each design chosen by us. Japanese fabric coat pant and Jodhpuri suits for men{from}. Shop online or visit us in Ghaziabad.",
    segments: [{ categoryIds: ["S2P", "S3P", "S5P", "SJ-2P", "SJ-3P"], fabric: "Japanese" }],
  },
  // Winter wear (owner 2026-12-31). Shawls and sweatshirts are always winter;
  // the other categories only count in a warm fabric. Products join by
  // themselves once they have a photo: name blazers and sweatshirts in the
  // texts when the first ones do.
  {
    slug: "winter",
    title: "Winter Collection",
    subtitle: "Shawls, tweed jackets and woolen sets for the cold months",
    seoTitle: "Winter Wear: Shawls, Tweed Jackets & Woolen Sets",
    description: "Each design chosen by us. Woolen shawls, tweed Nehru jackets, woolen suits and cord sets for winter{from}. Shop online or visit us in Ghaziabad.",
    segments: [
      { categoryIds: ["SHWL", "SWT-SHT"] },
      { categoryIds: ["NHJ", "BLZ", "S3P"], fabric: "Tweed" },
      { categoryIds: ["NHJ"], fabric: "Cotton Wool" },
      { categoryIds: ["ST", "RMS", "CRD"], fabric: "Woolen" },
    ],
  },
  // Owner ask (2026-10-22): every product stocked in 3XL and up, across all
  // categories. Codes from the `sizes` table, which stops at 7XL|54 today;
  // 8XL-10XL follow its +2in bust pattern so they match once created with
  // those exact codes.
  {
    slug: "plus-size",
    title: "Plus Size",
    subtitle: "Ethnic wear in 3XL and up",
    seoTitle: "Plus Size Ethnic Wear, 3XL and Up",
    description: "Plus size ethnic wear in 3XL and up from Bindal's Creation, Ghaziabad: every piece we stock in those sizes, in one place. Shop online or visit our store.",
    sizes: ["3XL|46", "4XL|48", "5XL|50", "6XL|52", "7XL|54", "8XL|56", "9XL|58", "10XL|60"],
  },
  // Wedding pages by function (owner 2026-12-05), in the order the functions
  // happen. Titles only: no subtitle, and `description` is only the meta
  // description. Kept last so the plain category pages above stay the
  // "More like this" group (first match wins).
  // Each segment is one category set with its own price band (minPrice is
  // inclusive, maxPrice exclusive: "under"); "Suit (3 Pc)" is men's
  // coat-pant-waistcoat suits. Segment pages resolve to at most
  // MAX_SCOPED_PRODUCT_IDS products, newest first: raise a price floor before
  // one outgrows it. `colors` (colour families) only works with
  // `categoryIds`, never with `segments`.
  {
    slug: "engagement",
    title: "Rishta Pakka",
    seoTitle: "Engagement & Roka Outfits in Ghaziabad",
    description: "Lehengas, gowns, sarees, Jodhpuri suits and Indo-western outfits for the roka and sagai from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    segments: [
      { categoryIds: ["LE", "GWN", "SA"], minPrice: 5000 },
      { categoryIds: ["ST"], minPrice: 4000 },
      { categoryIds: ["SKT-TOP", "SJ-2P", "SJ-3P", "IW", "S3P", "BLZ", "C-IW", "C-KP"] },
    ],
  },
  {
    slug: "haldi",
    title: "Genda Phool Haldi",
    seoTitle: "Haldi Outfits in Ghaziabad",
    description: "Yellow and marigold suits, kurtis, lehengas, sarees and kurta pajamas for the haldi from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    categoryIds: ["ST", "RMS", "KUR", "SHR", "SKT-TOP", "LE", "SA", "KP", "SK", "NHJ", "C-KP"],
    colors: ["Yellow", "Orange"],
  },
  {
    slug: "mehendi",
    title: "Mehendi Masti",
    seoTitle: "Mehendi Outfits in Ghaziabad",
    description: "Green and bright sharara suits, lehengas, gowns and kurta sets for the mehendi (mehndi) from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    categoryIds: ["SHR", "ST", "RMS", "SKT-TOP", "LE", "GWN", "KP", "SK", "NHJ", "C-KP"],
    colors: ["Green", "Pink", "Orange", "Multi/Printed"],
  },
  {
    slug: "sangeet",
    title: "Sangeet Sitaare",
    seoTitle: "Sangeet Outfits in Ghaziabad",
    description: "Lehengas, gowns, skirt-crop tops, Indo-western outfits and Nehru jackets for the sangeet from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    categoryIds: ["LE", "SKT-TOP", "SHR", "GWN", "IW", "NHJ", "SJ-2P", "SJ-3P", "BLZ", "C-IW", "C-KP", "C-S3P", "C-S5P"],
  },
  {
    slug: "bhaat",
    title: "Mama Ka Bhaat",
    seoTitle: "Bhaat Outfits in Ghaziabad",
    description: "Sarees, suits, kurta pajamas, Nehru jackets and shawls for the bhaat from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    categoryIds: ["SA", "ST", "RMS", "KP", "NHJ", "SHWL", "DPT", "C-KP", "C-S3P", "C-S5P"],
  },
  {
    slug: "shaadi",
    title: "Dhoom Dhaam Shaadi",
    seoTitle: "Wedding Day Outfits & Sherwanis in Ghaziabad",
    description: "Bridal lehengas, wedding sarees, sherwanis, Jodhpuri suits and kids' wear for the shaadi from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    segments: [
      { categoryIds: ["LE", "SA"], minPrice: 5000 },
      { categoryIds: ["GWN"], minPrice: 7000 },
      { categoryIds: ["ST"], minPrice: 4000 },
      { categoryIds: ["SHR", "SW", "SJ-2P", "SJ-3P", "S3P", "GSFa", "GMala", "ACC", "C-SW", "C-S5P", "C-S3P", "C-IW", "C-KP"] },
    ],
  },
  {
    slug: "cocktail-reception",
    title: "Rangeen Raat",
    seoTitle: "Cocktail & Reception Outfits in Ghaziabad",
    description: "Gowns, sequin sarees, reception lehengas, blazers and suits for the cocktail and reception from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    segments: [
      { categoryIds: ["GWN", "SA"], minPrice: 5000 },
      { categoryIds: ["LE"], minPrice: 10000 },
      { categoryIds: ["DRS", "SKT-TOP", "BLZ", "S2P", "S3P", "S5P", "SJ-2P", "SJ-3P", "IW", "C-S3P", "C-S5P", "C-IW"] },
    ],
  },
  {
    slug: "nayi-dulhan",
    title: "Nayi Naveli",
    seoTitle: "Bridal Trousseau & New Bride Outfits in Ghaziabad",
    description: "Red, maroon and pink sarees, suits and lehengas for the bridal trousseau and mooh dikhai from Bindal's Creation, Ghaziabad. Shop online or visit our store.",
    categoryIds: ["SA", "ST", "RMS", "LE"],
    colors: ["Red", "Maroon/Wine", "Pink"],
  },
];

// The wedding function pages above, in function order: the row of links on
// the home page, Shaadi Shimmer and each function page.
export const WEDDING_FUNCTION_SLUGS = [
  "engagement",
  "haldi",
  "mehendi",
  "sangeet",
  "bhaat",
  "shaadi",
  "cocktail-reception",
  "nayi-dulhan",
];

// PostgREST `or` filter body (no outer parentheses) matching any segment.
export function segmentsFilter(segments) {
  return segments
    .map(({ categoryIds, minPrice, maxPrice, fabric }) => {
      const parts = [`categoryid.in.(${categoryIds.join(",")})`];
      if (minPrice != null) parts.push(`retailprice.gte.${minPrice}`);
      if (maxPrice != null) parts.push(`retailprice.lt.${maxPrice}`);
      if (fabric) parts.push(`fabric.eq.${fabric}`);
      return parts.length > 1 ? `and(${parts.join(",")})` : parts[0];
    })
    .join(",");
}

// Meta description. Without a known price the sentence simply leaves it out.
export function collectionDescription(collection, lowestPrice) {
  const from = lowestPrice ? ` from ₹${Number(lowestPrice).toLocaleString("en-IN")}` : "";
  return collection.description.replace("{from}", from);
}

export function getCollection(slug) {
  return COLLECTIONS.find((c) => c.slug === slug) || null;
}
