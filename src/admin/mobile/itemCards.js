// The phone item screen as colour cards (docs/superpowers/specs/2026-12-17-phone-item-colour-stock-design.md).
// Cards are worked out from what is stored (variants, Drive photos) plus what was added on this
// screen (`extras`: one per "Add a colour", holding its new photos and size lines), so a slow
// Drive answer or a stock reload never wipes what was typed.

let nextId = 0;
export const newId = (kind) => `${kind}-${++nextId}`;

/** A colour added on this screen; its colour is picked before it takes photos. */
export function newExtra(color = null) {
  return { id: newId("colour"), color, photos: [], sizes: [] };
}

/**
 * { unsorted, cards, pending }: Drive photos with no colour; one card per colour, in the
 * order the item's stock, then Drive folders, then this screen's additions name them; and the
 * colours added here that have no colour picked yet.
 * Card: { color, extraId, drive: [photo], stock: [variant], photos: [new], sizes: [new line] }.
 */
export function buildCards({ variants = [], drivePhotos = [], extras = [] }) {
  const colours = [];
  const seen = new Set();
  const add = (c) => {
    if (c && !seen.has(c)) {
      seen.add(c);
      colours.push(c);
    }
  };
  variants.forEach((v) => add(v.color));
  drivePhotos.forEach((p) => add(p.color));
  extras.forEach((e) => add(e.color));

  const cards = colours.map((color) => {
    const extra = extras.find((e) => e.color === color);
    return {
      color,
      extraId: extra?.id ?? null,
      drive: drivePhotos.filter((p) => p.color === color),
      stock: variants.filter((v) => v.color === color),
      photos: extra?.photos ?? [],
      sizes: extra?.sizes ?? [],
    };
  });
  return {
    unsorted: drivePhotos.filter((p) => !p.color),
    cards,
    pending: extras.filter((e) => !e.color),
  };
}

const isWhole = (q, min) => String(q).trim() !== "" && Number.isInteger(Number(q)) && Number(q) >= min;
const isCount = (q, unitType) =>
  unitType === "meter" ? String(q).trim() !== "" && Number.isFinite(Number(q)) && Number(q) >= 0 : isWhole(q, 0);

/** What stops a card being saved, in words for the shop, or null when it is fine. */
export function cardProblem(card, corrections, unitType) {
  if (card.drive.length + card.photos.length > 0 && card.stock.length + card.sizes.length === 0) {
    return `Add at least one size and how many pieces of ${card.color}.`;
  }
  if (card.sizes.some((s) => !s.size || !isWhole(s.quantity, 1))) {
    return "Each new size needs a size and at least 1 piece, or remove it.";
  }
  if (card.stock.some((v) => v.variantid in corrections && !isCount(corrections[v.variantid], unitType))) {
    return "Stock must be a whole number, 0 or more.";
  }
  return null;
}

/**
 * The stock to save: corrections first (counts that changed), then new sizes, one line per
 * colour and size (the same size typed twice on a card is added up).
 */
export function stockChanges(cards, corrections) {
  const fixes = cards.flatMap((c) =>
    c.stock
      .filter((v) => v.variantid in corrections && Number(corrections[v.variantid]) !== v.stock)
      .map((v) => ({ color: v.color, size: v.size, variant: v, from: v.stock, to: Number(corrections[v.variantid]) })),
  );
  const adds = new Map();
  for (const c of cards) {
    for (const { size, quantity } of c.sizes) {
      if (!size || !isWhole(quantity, 1)) continue;
      const key = `${c.color}|${size}`;
      adds.set(key, { color: c.color, size, quantity: (adds.get(key)?.quantity ?? 0) + Number(quantity) });
    }
  }
  return [...fixes, ...adds.values()];
}

/** New photos in screen order, each with its card's colour: what gets uploaded. */
export function newPhotos(cards) {
  return cards.flatMap((c) => c.photos.map((p) => ({ id: p.id, file: p.file, color: c.color })));
}
