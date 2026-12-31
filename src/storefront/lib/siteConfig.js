// Storefront chrome content (promo line + header nav), kept here so seasonal
// copy can be swapped without touching layout code.

// Home page offer band (components/home/OfferBand.jsx). Must match a real, owner-confirmed
// row in the discounts table; the band hides itself after `endsOn` (India date).
export const HOME_OFFER = {
  code: "GET500",
  endsOn: "2026-11-30",
  headline: "₹500 off orders above ₹2,000",
  terms: "Enter the code at checkout. Valid till 30 Nov 2026.",
};

// Rotating promo line. Each message is plain text, or a link via `to`
// (internal route) or `href` (external URL). Add a discount message only once
// the owner confirms real terms.
export const PROMO_MESSAGES = [
  { text: "Delivery across India · free above ₹5,000" },
  { text: "Shop Shaadi Shimmer, our wedding season picks", to: "/collections/diwali" },
  { text: "Winter Collection: shawls, jackets and woolen sets", to: "/collections/winter" },
  { text: "Seen a look you love? We'll make it for you", to: "/customize" },
  { text: "Plus sizes up to 6XL — hard to find, stocked here" },
];

// Desktop category row and mobile drawer. `highlight` marks the seasonal tab.
// Category links open category collections (lib/collections.js).
export const NAV_LINKS = [
  { label: "Shaadi Shimmer", to: "/collections/diwali", highlight: true },
  { label: "Sarees", to: "/collections/sarees" },
  { label: "Lehengas", to: "/collections/lehengas" },
  { label: "Suits", to: "/collections/suits" },
  { label: "Kurtis", to: "/collections/kurtis" },
  { label: "Gowns", to: "/collections/gowns" },
  { label: "Men", to: "/collections/men" },
  { label: "Kids", to: "/collections/kids" },
  { label: "Custom Tailoring", to: "/customize" },
  { label: "Shop All", to: "/shop" },
];

// The plain category pages from the header, used wherever a page offers "browse instead".
export const CATEGORY_LINKS = NAV_LINKS.filter((l) => l.to.startsWith("/collections/") && !l.highlight);

// Extra links shown only in the mobile drawer (desktop reaches them via footer).
export const DRAWER_LINKS = [
  { label: "About", to: "/about" },
  { label: "Contact", to: "/contact" },
];

// From the shop's Google Business Profile. Offered to every customer: Google does not allow asking
// only happy ones, or offering anything in return.
export const GOOGLE_REVIEW_URL = "https://g.page/r/CayP03i6bmA3EBE/review";
// Where shoppers can read every Google review of the shop (home reviews section). null hides the link.
export const GOOGLE_REVIEWS_URL = null;
export const STORE_LATITUDE = 28.6658525;
export const STORE_LONGITUDE = 77.4270128;
export const GOOGLE_MAPS_URL = "https://maps.google.com/?cid=3990311017020362668";

// The shop's phone, answered by staff in shop hours; the same number takes WhatsApp.
export const SHOP_PHONE_TEL = "tel:+919810873280";

// Where store-pickup orders are collected (checkout and order pages).
export const SHOP_ADDRESS = "58 Sihani Gate Market, Near Durga Bhabhi Chowk, Ghaziabad, UP 201001";
