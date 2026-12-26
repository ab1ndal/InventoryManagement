import { imageUrl } from "./imageVariant";
import { supabase } from "lib/supabaseClient";
import { orderImagesByStock } from "./stock";

// Product images are indexed in the public-readable `productimages` table:
// one row per image with `imageurl` (a full public URL into the `mockups`
// storage bucket), `displayorder` (sequence) and `productcolor`. Requests are
// batched per microtask into a single `in(...)` query and the resolved URLs
// are cached per product, ordered by `displayorder` with photos of in-stock
// colours first (see orderImagesByStock). The `producturl` column
// on `products` holds dead Google Drive links and is NOT a usable image source.

// productid -> Promise<string[]> of full image URLs, in-stock colours first.
// Cached so a product rendered in multiple places is queried only once.
const cache = new Map();
// The same lists where they are already known, so a card can draw its photo in its first paint.
const knownPaths = new Map();

// image url -> its `productcolor` tag, filled as images load, so the product
// page can show the photo of the colour a shopper picks.
const colorByUrl = new Map();

// A grid renders one <ProductCard> per product, each asking for its images in
// its own effect. Querying per product is an N+1 flood: ~140 requests contend
// for the browser's 6-connections-per-host budget and stall the whole page on
// higher-latency links. Instead we batch: every productid requested within the
// same microtask is folded into a single `in(...)` query. Max ~1 query per tick
// regardless of grid size.
let pendingIds = [];
let pendingResolvers = new Map(); // productid -> resolve(string[])
let flushScheduled = false;

// Cap ids per request so the query URL can't grow unbounded on huge grids.
const BATCH_SIZE = 100;

async function fetchChunk(ids) {
  const rowsById = new Map(ids.map((id) => [id, []]));
  const variantsById = new Map();
  const [images, variants] = await Promise.all([
    supabase
      .from("productimages")
      .select("productid,imageurl,displayorder,productcolor")
      .in("productid", ids)
      .order("productid", { ascending: true })
      .order("displayorder", { ascending: true }),
    supabase.from("productsizecolors").select("productid,color,stock").in("productid", ids),
  ]);

  if (!images.error && images.data) {
    for (const row of images.data) {
      const bucket = rowsById.get(row.productid);
      if (bucket && row.imageurl) {
        bucket.push(row);
        if (row.productcolor) colorByUrl.set(row.imageurl, row.productcolor);
      }
    }
  }
  // Without stock (query failed) the photos simply stay in displayorder.
  if (!variants.error && variants.data) {
    for (const row of variants.data) {
      if (!variantsById.has(row.productid)) variantsById.set(row.productid, []);
      variantsById.get(row.productid).push(row);
    }
  }

  const grouped = new Map();
  for (const [id, rows] of rowsById) {
    grouped.set(id, orderImagesByStock(rows, variantsById.get(id)).map((row) => row.imageurl));
  }
  return grouped;
}

async function flush() {
  const ids = pendingIds;
  const resolvers = pendingResolvers;
  pendingIds = [];
  pendingResolvers = new Map();
  flushScheduled = false;

  try {
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const chunk = ids.slice(i, i + BATCH_SIZE);
      // eslint-disable-next-line no-await-in-loop
      const grouped = await fetchChunk(chunk);
      for (const id of chunk) resolvers.get(id)(grouped.get(id) || []);
    }
  } catch {
    // Never leave a caller hanging: resolve everything still pending to [].
    for (const resolve of resolvers.values()) resolve([]);
  }
}

function resolve(productid) {
  return new Promise((res) => {
    pendingResolvers.set(productid, res);
    pendingIds.push(productid);
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(flush);
    }
  });
}

export { imageUrl } from "./imageVariant";

/**
 * Resolve ALL image URLs for a product, in-stock colours first.
 * @param {string} productid
 * @returns {Promise<string[]>}
 */
// The colour tag of an image loaded by getProductImagePaths, or null.
export function imageColor(url) {
  return colorByUrl.get(url) ?? null;
}

// Postgres's ascending order, which fetchChunk relies on: a missing displayorder sorts last.
function byDisplayOrder(a, b) {
  if (a.displayorder == null || b.displayorder == null)
    return (a.displayorder == null) - (b.displayorder == null);
  return a.displayorder - b.displayorder;
}

/**
 * Seed the cache from product rows that already embed `productimages(imageurl,displayorder,productcolor)`
 * and `productsizecolors(color,stock)`, so a grid or product page shows its photos without a second
 * round trip to the database after the product query (that wait held back the largest image on phones).
 * Ordered exactly as fetchChunk orders them. Rows without the embed, or already cached, are skipped.
 * @param {Array<{productid:string, productimages?:object[], productsizecolors?:object[]}>} rows
 */
export function primeProductImages(rows) {
  for (const row of rows || []) {
    if (!row?.productid || !Array.isArray(row.productimages) || cache.has(row.productid)) continue;
    const images = row.productimages
      .filter((img) => img.imageurl)
      .sort(byDisplayOrder);
    for (const img of images) if (img.productcolor) colorByUrl.set(img.imageurl, img.productcolor);
    const paths = orderImagesByStock(images, row.productsizecolors).map((img) => img.imageurl);
    cache.set(row.productid, Promise.resolve(paths));
    knownPaths.set(row.productid, paths);
  }
}

// The product's image URLs when primeProductImages has them, else null (ask getProductImagePaths).
export const knownProductImagePaths = (productid) => knownPaths.get(productid) ?? null;

export function getProductImagePaths(productid) {
  if (!productid) return Promise.resolve([]);
  if (!cache.has(productid)) {
    cache.set(
      productid,
      resolve(productid).catch(() => [])
    );
  }
  return cache.get(productid);
}

/**
 * Resolve ALL image URLs for a product (optionally transformed).
 * @param {string} productid
 * @param {object} [transform]  see imageUrl()
 * @returns {Promise<string[]>}
 */
export function getProductImages(productid, transform) {
  return getProductImagePaths(productid).then((paths) =>
    paths.map((p) => imageUrl(p, transform)).filter(Boolean)
  );
}

/**
 * Resolve a product's primary (first) image URL. Null when none exist.
 * @param {string} productid
 * @param {object} [transform]  see imageUrl()
 * @returns {Promise<string|null>}
 */
export function getProductImageUrl(productid, transform) {
  return getProductImages(productid, transform).then((urls) => urls[0] ?? null);
}
