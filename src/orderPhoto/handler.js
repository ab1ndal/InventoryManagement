import { timingSafeEqual } from "crypto";
import { composeOrderPhoto, MAX_TILES } from "./compose";

const MAX_LINE_CHARS = 120;
const FETCH_TIMEOUT_MS = 8000;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const SUPABASE_HOST = /^[a-z0-9-]+\.supabase\.co$/;
const MOCKUPS_PATH = "/storage/v1/object/public/mockups/";
const DOT_SEGMENT = /(^|[/\\])(\.|%2e){2}([/\\]|$)/i;

// Code points, like shopAlert.ts counts them; `.length` would count an emoji as two.
const charCount = (s) => [...s].length;

const fail = (status, error) => ({ status, contentType: "application/json", body: { error } });

function secretMatches(given, expected) {
  if (!expected || typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Returns the normalised address when `value` is a public `mockups` file, else null. The address is
// parsed rather than pattern-matched: a regex lets `https://evil.com#.supabase.co/...` through, and
// the fetch would then go to evil.com.
function mockupUrl(value) {
  if (typeof value !== "string" || DOT_SEGMENT.test(value)) return null;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  const ok =
    u.protocol === "https:" &&
    !u.username &&
    !u.password &&
    !u.port &&
    SUPABASE_HOST.test(u.hostname) &&
    u.pathname.startsWith(MOCKUPS_PATH);
  return ok ? u.href : null;
}

// A photo that is not a public `mockups` file is refused outright: this endpoint must never be a way
// to make the server fetch an arbitrary address.
function validateTiles(tiles) {
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > MAX_TILES) {
    return `tiles must contain 1-${MAX_TILES} items`;
  }
  for (const t of tiles) {
    if (!t || typeof t.line1 !== "string" || typeof t.line2 !== "string") return "each tile needs line1 and line2 text";
    if (charCount(t.line1) > MAX_LINE_CHARS || charCount(t.line2) > MAX_LINE_CHARS) {
      return `line1 and line2 must be at most ${MAX_LINE_CHARS} characters`;
    }
    if (t.imageUrl != null && !mockupUrl(t.imageUrl)) {
      return "imageUrl must be a public mockups storage URL";
    }
  }
  return null;
}

export async function defaultFetchImage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get("content-length")) > MAX_IMAGE_BYTES) throw new Error("image too large");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error("image too large");
  return buf;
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
    tiles.map(async (t) => ({ image: await loadImage(t.imageUrl && mockupUrl(t.imageUrl), fetchImage), line1: t.line1, line2: t.line2 }))
  );
  return { status: 200, contentType: "image/jpeg", body: await composeOrderPhoto(loaded) };
}
