// Pure content for the shop-staff WhatsApp alert: which photo each item gets, the tile labels drawn on it,
// and the template body params. No I/O here.

/** unavailableQty: units the paid order could not take from stock (refunded or marked unavailable). */
export type AlertItem = {
  productId: string;
  productName: string;
  color: string | null;
  size: string | null;
  qty: number;
  unavailableQty: number;
};
export type ProductImage = { productid: string; productcolor: string | null; displayorder: number | null; imageurl: string };

export const MAX_TILES = 12;
// Backstops only: the composer shrinks a wide line to fit the tile, down to a floor size (bold 26 px
// line1, regular 20 px line2). These caps are about what still fits at that floor; past them the text
// would be clipped at the tile edge.
const LINE1_MAX = 44;
const SHORT_NAME_MAX = 45;
const LINE2_MAX = 64; // the image endpoint rejects > 120
const NOTE_SEP = " · ";
const NO_REMITTANCE = "no remittance (paid by store credit)";
const ITEMS_PARAM_MAX = 900;
const ITEM_COLOUR_MAX = 20;

// Same rule as src/storefront/lib/imageVariant.js: only .webp files in the public mockups bucket have _600.
const MOCKUP_FILE = /^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/public\/mockups\/(.+)$/;
const WEBP = /\.webp$/i;
// Same rule as src/orderPhoto/handler.js mockupUrl: the endpoint 400s the whole request for any other
// photo address, which would stop the alert, so such photos are never sent.
const SUPABASE_HOST = /^[a-z0-9-]+\.supabase\.co$/;
const MOCKUPS_PATH = "/storage/v1/object/public/mockups/";
const DOT_SEGMENT = /(^|[/\\])(\.|%2e){2}([/\\]|$)/i;

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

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

function isMockupUrl(value: string): boolean {
  if (DOT_SEGMENT.test(value)) return false;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.username && !u.password && !u.port && SUPABASE_HOST.test(u.hostname) &&
    u.pathname.startsWith(MOCKUPS_PATH);
}

export function pickPhoto(item: AlertItem, images: ProductImage[]): { url: string | null; otherColour: string | null } {
  const own = images
    .filter((i) => i.productid === item.productId && isMockupUrl(i.imageurl))
    .sort((a, b) => (a.displayorder ?? 1e9) - (b.displayorder ?? 1e9));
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
  const head = `${n}) ${item.productId}`;
  const tail = `x${item.qty}`;
  const join = (colour: string, size: string) => [head, colour, size, tail].filter(Boolean).join("  ");
  let colour = item.color?.trim() ?? "";
  let size = formatSize(item.size);
  let line1 = join(colour, size);
  const len = (s: string) => [...s].length;
  if (len(line1) > LINE1_MAX && colour) {
    // Product id and quantity matter most to staff, so the colour is what gets cut.
    const room = LINE1_MAX - len(join("", size)) - 2;
    colour = room >= 2 ? truncate(colour, room, false) : "";
    line1 = join(colour, size);
  }
  if (len(line1) > LINE1_MAX && size) {
    // The letter size alone still finds the piece; the bust measurement is what goes.
    size = item.size?.split("|")[0].trim() ?? "";
    line1 = join(colour, size);
  }
  if (len(line1) > LINE1_MAX && size) {
    size = "";
    line1 = join(colour, size);
  }
  // Notes first: if the line is cut at the tile edge, the product name tail is what is lost.
  const line2 = [unavailableNote(item, true), otherColour && `Photo is ${otherColour}`, shortName(item.productName)]
    .filter(Boolean)
    .join(NOTE_SEP);
  return { line1, line2: truncate(line2, LINE2_MAX, false) };
}

/** Same signal as the email_shop item note, also counting units the confirm step refunded for lack of stock. */
function unavailableNote(item: AlertItem, loud: boolean): string {
  const n = Math.min(item.unavailableQty, item.qty);
  if (n <= 0) return "";
  const text = loud ? "OUT OF STOCK" : "out of stock";
  return n >= item.qty ? text : `${n}${loud ? ` of ${item.qty}` : ""} ${text}`;
}

/** Meta rejects newlines, tabs and 5+ consecutive spaces in body params. */
export function cleanParam(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

const amountFormat = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const amountFormat2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatAmount = (n: number) => (Number.isInteger(n) ? amountFormat : amountFormat2).format(n);

export function templateParams(p: { orderRef: string; gatewayAmount: number; remitText: string; items: AlertItem[] }): string[] {
  const listed = p.items
    .slice(0, MAX_TILES)
    .map((i) => {
      const line = [i.productId, truncate(i.color?.trim() ?? "", ITEM_COLOUR_MAX, false), formatSize(i.size), `x${i.qty}`]
        .filter(Boolean)
        .join(" ");
      const note = unavailableNote(i, false);
      return note ? `${line} (${note})` : line;
    })
    .join("; ");
  const more = p.items.length - MAX_TILES;
  const suffix = more > 0 ? `; +${more} more items, see Admin` : "";
  const line = truncate(cleanParam(listed), ITEMS_PARAM_MAX - suffix.length, false) + suffix;
  return [
    cleanParam(p.orderRef),
    formatAmount(p.gatewayAmount),
    // Nothing reaches the bank when store credit or a voucher paid it all, whatever WHATSAPP_REMIT_TEXT says.
    p.gatewayAmount === 0 ? NO_REMITTANCE : cleanParam(p.remitText),
    String(p.items.length),
    cleanParam(line),
  ];
}
