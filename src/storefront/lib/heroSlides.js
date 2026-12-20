// Home page hero slides, shown in this order. The first is the one nearly
// every visitor sees: the hero no longer rotates on its own (carousels past
// the first slide get little attention), so later slides are for visitors who
// swipe or pick a dot.
//
// Each slide has one image: a wide { url } (e.g. "/hero/wedding-desktop.webp"
// in /public) and a portrait { mobileUrl } for phones held upright.
//
// The /hero banners are AI-generated with our real products as garment
// references (scripts/generate-hero-banners.mjs, 2026-10-22): desktop
// 2560x976 with the left 40% kept clear for the copy, mobile 1088x1360 with
// the bottom quarter clear.

// Upright phones get the portrait file; everything else, landscape phones
// included, gets the wide banner.
export const HERO_PORTRAIT_MEDIA = "(max-width: 767px) and (orientation: portrait)";

// The <source> list for one slide, best first; a browser downloads only the first it can use. The AVIF
// copies are about half the size and come from scripts/encode-hero-avif.sh. The .webp files are for
// browsers without AVIF. Phones get one 828px file, about twice their width: on 3x screens the extra
// pixels cost download time and are hard to see in a photo.
export function heroSources({ url, mobileUrl }) {
  const wide = url.replace(/\.webp$/, "");
  const portrait = mobileUrl.replace(/\.webp$/, "");
  return [
    { media: HERO_PORTRAIT_MEDIA, type: "image/avif", srcSet: `${portrait}-828.avif` },
    { media: HERO_PORTRAIT_MEDIA, srcSet: mobileUrl },
    { type: "image/avif", srcSet: `${wide}-1440.avif 1440w, ${wide}-2560.avif 2560w`, sizes: "100vw" },
  ];
}

// Upright phones: the hero fills what is left of the first screen after the
// header (promo line 32px, logo row 57px, search row 46px) and the category
// band (118px), less 72px so the first row of the trust band below (the
// order, customer and design counts) shows before any scroll. 125vw is the
// portrait banner's own 4:5 shape, so tall phones never stretch it. Browsers
// without svh drop the height and keep the 4:5 aspect ratio.
// Wide layout: the banner's 2.6:1 shape, capped so the counts row still shows
// under the 150px desktop header; landscape phones (`short:`) have no room for
// it and keep only the header above the hero.
export const HERO_SECTION_SIZE =
  "aspect-[4/5] h-[clamp(330px,calc(100svh-325px),125vw)] " +
  "banner:h-auto banner:aspect-[2.6/1] banner:min-h-[340px] banner:max-h-[min(740px,calc(100svh-235px))] " +
  "short:min-h-0 short:max-h-[calc(100svh-150px)]";

export const HERO_SLIDES = [
  {
    id: "diwali",
    headline: "Shaadi Shimmer",
    subline: "Handpicked festive pieces for the wedding season.",
    cta: "Discover the shimmer",
    href: "/collections/diwali",
    // Wedding banner since 2026-12-01; the Diwali banner is kept in
    // assets/hero-archive/diwali for next Diwali.
    images: [{ url: "/hero/wedding-desktop.webp", mobileUrl: "/hero/wedding-mobile.webp" }],
  },
  // Second on purpose (owner 2026-10-25): made-to-order tailoring is a key
  // differentiator.
  {
    id: "customize",
    headline: "Seen a look you love?",
    subline: "Send us the photo. Our tailors will make it for you, in your size.",
    cta: "Get a quote",
    href: "/customize",
    images: [{ url: "/hero/customize-desktop.webp", mobileUrl: "/hero/customize-mobile.webp" }],
  },
  {
    id: "sarees",
    headline: "Sarees for every celebration",
    subline: "Silk, chiffon, georgette and cotton sarees for weddings, pujas and every day.",
    cta: "Shop sarees",
    href: "/collections/sarees",
    images: [{ url: "/hero/sarees-desktop.webp", mobileUrl: "/hero/sarees-mobile.webp" }],
  },
  {
    id: "lehengas",
    headline: "Lehengas & gowns",
    subline: "Bridal, festive and lighter lehengas for smaller functions.",
    cta: "Shop lehengas",
    href: "/collections/lehengas",
    images: [{ url: "/hero/lehengas-desktop.webp", mobileUrl: "/hero/lehengas-mobile.webp" }],
  },
  {
    id: "mens-festive",
    headline: "Men's festive",
    subline: "Sherwanis and kurta pajamas for pujas, weddings and everything between.",
    cta: "Shop menswear",
    href: "/collections/men",
    images: [{ url: "/hero/mens-festive-desktop.webp", mobileUrl: "/hero/mens-festive-mobile.webp" }],
  },
  {
    id: "plus-size",
    headline: "Plus size, 3XL and up",
    subline: "Festive suits, kurtis and jackets in sizes that fit beautifully.",
    cta: "Shop plus size",
    href: "/collections/plus-size",
    images: [{ url: "/hero/plus-size-desktop.webp", mobileUrl: "/hero/plus-size-mobile.webp" }],
  },
];
