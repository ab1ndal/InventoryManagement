import { listDrivePhotos } from "./uploadClient";

// Drive photo lists per BC code, kept for this tab. One Drive lookup takes about two seconds even
// from India (three Drive round trips in a row on the server), so Home and "Edit product" start
// it before the item opens, and the item screen joins a lookup already under way.
const seen = new Map(); // BC code → photos
const inFlight = new Map(); // BC code → Promise<photos>

/** The photos last loaded for this code in this tab, or null. */
export const seenDrivePhotos = (productId) => seen.get(productId) ?? null;

/** Keeps the list after a move or delete on the item screen. */
export const rememberDrivePhotos = (productId, photos) => seen.set(productId, photos);

export function forgetDrivePhotos() {
  seen.clear();
  inFlight.clear();
}

/**
 * The photos in Drive for a code. Joins a lookup already under way unless `fresh` (after a save,
 * when that lookup could predate the new photos). Throws what listDrivePhotos throws.
 */
export function loadDrivePhotos(productId, { fresh = false } = {}) {
  if (!fresh && inFlight.has(productId)) return inFlight.get(productId);
  const lookup = listDrivePhotos(productId)
    .then(({ photos }) => {
      // A newer fresh lookup owns the cache; this older answer may miss its photos.
      if (inFlight.get(productId) === lookup) seen.set(productId, photos);
      return photos;
    })
    .finally(() => {
      if (inFlight.get(productId) === lookup) inFlight.delete(productId);
    });
  inFlight.set(productId, lookup);
  return lookup;
}

/** Starts the lookup for codes not loaded or loading yet; a failure only warns. */
export function prefetchDrivePhotos(productIds) {
  for (const productId of productIds) {
    if (seen.has(productId) || inFlight.has(productId)) continue;
    loadDrivePhotos(productId).catch((err) =>
      console.warn("[mobile] photo prefetch failed", { productId, message: err.message }),
    );
  }
}
