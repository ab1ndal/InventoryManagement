// Search-facing wording shared by the app and the server's HTML, so the two always match.
// Pure, and free of app imports, because the server renderer loads it too.

// Names what Google already shows the home page for (Search Console, 2026-12-19). "Handpicked" is the owner's wording.
export const HOME_TITLE = "Handpicked Sarees, Lehengas & Jodhpuri Suits";
export const HOME_DESCRIPTION =
  "Indian ethnic wear for women, men and kids, each design chosen by us. Shop online or visit our family-run store in Ghaziabad. Custom tailoring too.";
export const SHOP_TITLE = "Shop Indian Ethnic Wear";
export const SHOP_DESCRIPTION =
  "Browse sarees, lehengas, suits, gowns and kurtis for women, plus kurta pajamas, sherwanis, shirts and Nehru jackets for men, from Bindal's Creation, Ghaziabad.";

// Google shows about this many characters of a description.
const DESCRIPTION_MAX = 160;

function clip(text) {
  if (text.length <= DESCRIPTION_MAX) return text;
  const cut = text.slice(0, DESCRIPTION_MAX - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

// Name, price and town lead every product's description: Search Console (2026-12-05) showed
// products at positions 1-3 with no clicks whose snippet was the description alone, without price.
export function productMetaDescription({ name, text, price }) {
  const lead = `${name}, ₹${Number(price).toLocaleString("en-IN")}, from Bindal's Creation in Ghaziabad.`;
  return clip(text ? `${lead} ${text}` : lead);
}

export function productImageAlt(name, colour, view, count = 1) {
  const named = colour && !name.toLowerCase().includes(colour.toLowerCase());
  const base = named ? `${name} in ${colour}` : name;
  return count > 1 ? `${base}, view ${view}` : base;
}
