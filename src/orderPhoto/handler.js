import { timingSafeEqual } from "crypto";
import { composeOrderPhoto, MAX_TILES } from "./compose";
import { MOCKUP_FILE } from "../storefront/lib/imageVariant";

const MAX_LINE_CHARS = 120;
const FETCH_TIMEOUT_MS = 8000;

const fail = (status, error) => ({ status, contentType: "application/json", body: { error } });

function secretMatches(given, expected) {
  if (!expected || typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// A photo that is not a public `mockups` file is refused outright: this endpoint must never be a way
// to make the server fetch an arbitrary address.
function validateTiles(tiles) {
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > MAX_TILES) {
    return `tiles must contain 1-${MAX_TILES} items`;
  }
  for (const t of tiles) {
    if (!t || typeof t.line1 !== "string" || typeof t.line2 !== "string") return "each tile needs line1 and line2 text";
    if (t.line1.length > MAX_LINE_CHARS || t.line2.length > MAX_LINE_CHARS) {
      return `line1 and line2 must be at most ${MAX_LINE_CHARS} characters`;
    }
    if (t.imageUrl != null && (typeof t.imageUrl !== "string" || !MOCKUP_FILE.test(t.imageUrl))) {
      return "imageUrl must be a public mockups storage URL";
    }
  }
  return null;
}

export async function defaultFetchImage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// A broken photo must not stop the alert, but must not hide either: the tile goes label-only and the
// failure is logged.
async function loadImage(url, fetchImage) {
  if (!url) return null;
  try {
    return await fetchImage(url);
  } catch (err) {
    console.error(
      JSON.stringify({ level: "warn", event: "order_photo_fetch_failed", url, reason: String(err?.message ?? err) })
    );
    return null;
  }
}

export async function orderPhotoResponse({ method, headers, body, secret, fetchImage = defaultFetchImage }) {
  if (method !== "POST") return fail(405, "method not allowed");
  if (!secretMatches(headers?.["x-order-photo-secret"], secret)) return fail(401, "unauthorized");
  const tiles = body?.tiles;
  const problem = validateTiles(tiles);
  if (problem) return fail(400, problem);
  const loaded = await Promise.all(
    tiles.map(async (t) => ({ image: await loadImage(t.imageUrl, fetchImage), line1: t.line1, line2: t.line2 }))
  );
  return { status: 200, contentType: "image/jpeg", body: await composeOrderPhoto(loaded) };
}
