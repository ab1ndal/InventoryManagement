// Search-facing wording shared by the app and the server's HTML, so the two always match.
// Pure, and free of app imports, because the server renderer loads it too.

// Ordered by what the shop stocks most, not by what has a photo yet: photos are still being added.
export const HOME_TITLE = "Indian Ethnic Wear for Women, Men & Kids in Ghaziabad";
export const HOME_DESCRIPTION =
  "Sarees, lehengas, suits, gowns and kurtis for women; kurta pajamas, sherwanis and shirts for men; kids' wear too. Custom tailoring in Ghaziabad.";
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
