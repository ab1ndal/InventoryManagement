// Pure content for the shop-staff WhatsApp alert: which photo each item gets, the tile labels drawn on it,
// and the template body params. No I/O here.

export type AlertItem = { productId: string; productName: string; color: string | null; size: string | null; qty: number };
export type ProductImage = { productid: string; productcolor: string | null; displayorder: number | null; imageurl: string };

const MAX_TILES = 12;
// The composer clips text wider than a 600 px tile (bold 46 px line1), so line1 stays this short.
const LINE1_MAX = 34;
const SHORT_NAME_MAX = 45;
const LINE2_MAX = 100; // the image endpoint rejects > 120
const ITEMS_PARAM_MAX = 900;

// Same rule as src/storefront/lib/imageVariant.js: only .webp files in the public mockups bucket have _600.
const MOCKUP_FILE = /^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/public\/mockups\/(.+)$/;
const WEBP = /\.webp$/i;

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

function tileUrl(url: string): string {
  const file = MOCKUP_FILE.exec(url)?.[1];
  if (!file || !WEBP.test(file)) return url;
  return url.replace(WEBP, "_600.webp");
}

/** Cut to `max` characters at a word boundary when possible, ending with "…". */
function truncate(s: string, max: number, atWord: boolean): string {
  const chars = [...s];
  if (chars.length <= max) return s;
  let cut = chars.slice(0, max - 1).join("");
  if (atWord) {
    const sp = cut.lastIndexOf(" ");
    if (sp > 0) cut = cut.slice(0, sp);
  }
  return cut.trimEnd() + "…";
}

export function pickPhoto(item: AlertItem, images: ProductImage[]): { url: string | null; otherColour: string | null } {
  const own = images
    .filter((i) => i.productid === item.productId)
    .sort((a, b) => (a.displayorder ?? Infinity) - (b.displayorder ?? Infinity));
  if (own.length === 0) return { url: null, otherColour: null };
  const exact = own.find((i) => norm(i.productcolor) === norm(item.color));
  if (exact) return { url: tileUrl(exact.imageurl), otherColour: null };
  return { url: tileUrl(own[0].imageurl), otherColour: own[0].productcolor?.trim() || null };
}

export function formatSize(size: string | null): string {
  if (!size) return "";
  const [label, bust] = size.split("|").map((s) => s.trim());
  return bust ? `${label} (${bust})` : label;
}

function shortName(title: string): string {
  const idx = title.search(/ with /i);
  const base = (idx >= 0 ? title.slice(0, idx) : title).trim();
  return truncate(base, SHORT_NAME_MAX, true);
}

export function tileLabels(n: number, item: AlertItem, otherColour: string | null): { line1: string; line2: string } {
  const parts = [`${n})`, item.productId];
  const line1 = [parts.join(" "), item.color?.trim(), formatSize(item.size), `x${item.qty}`]
    .filter(Boolean)
    .join("  ");
  let line2 = shortName(item.productName);
  if (otherColour) line2 += ` - photo is ${otherColour}, same design`;
  return { line1: truncate(line1, LINE1_MAX, false), line2: truncate(line2, LINE2_MAX, false) };
}

/** Meta rejects newlines, tabs and 5+ consecutive spaces in body params. */
export function cleanParam(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

const amountFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

export function templateParams(p: { orderRef: string; gatewayAmount: number; remitText: string; items: AlertItem[] }): string[] {
  const listed = p.items
    .slice(0, MAX_TILES)
    .map((i) => [i.productId, i.color?.trim(), formatSize(i.size), `x${i.qty}`].filter(Boolean).join(" "))
    .join("; ");
  const more = p.items.length - MAX_TILES;
  const line = more > 0 ? `${listed}; +${more} more items, see Admin` : listed;
  return [
    cleanParam(p.orderRef),
    amountFormat.format(p.gatewayAmount),
    cleanParam(p.remitText),
    String(p.items.length),
    truncate(cleanParam(line), ITEMS_PARAM_MAX, false),
  ];
}
