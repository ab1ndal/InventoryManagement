/**
 * POST inventory-photos (admin JWT). Design: docs/superpowers/specs/2026-12-03-mobile-add-item-design.md.
 *
 *   {productId, color, fileName, contentType, dataBase64}
 *   → 200 {fileId, folderUrl, producturlKept}
 *
 * Uploads one product photo to Drive as the shop account:
 *   <root> / <category name> / <BC code> / [<colour>] / <timestamp>-<fileName>
 * The category comes from the product row, never from the client. products.producturl is set to
 * the BC folder when it is null; a different existing link is left alone (producturlKept: true).
 *
 *   {action: "list", productId}
 *   → 200 {photos: [{fileId, color, thumbnail}], truncated}
 *
 * Lists the photos already in Drive for a BC code, so the phone can show them and start a colour
 * card per colour folder. The app's own BC folders are found by name, not through the category:
 * drive.file only sees folders this app made, so the name is exact, and a product whose category
 * changed still finds its older folder. Photos directly in the BC folder have color null.
 *
 * With the service account set (deps.linked), the folder producturl links to counts too, so
 * folders staff made by hand in Drive show up. Hand-made names are free text: a subfolder there is
 * a colour only when the product has that colour, and a product with one colour gets it for every
 * photo without one. Only images are listed; videos stay in Drive. `thumbnail` is a
 * data: URL of a small preview (Drive's thumbnailLink needs the shop account's token), or null
 * when Drive has none yet or it could not be fetched.
 *
 *   {action: "move", productId, fileId, color}
 *   → 200 {fileId, color}
 *
 * Files one of the product's photos under a colour: moves it into <BC folder>/<color> (made if
 * missing) of the BC folder it already lives under. `color` must be a known colour code and comes
 * back in its DB spelling; a photo already in that folder is left where it is.
 *
 *   {action: "trash", productId, fileId}
 *   → 200 {fileId}
 *
 * Puts one of the product's photos in the Drive trash (restorable there for 30 days). Google lets
 * only a file's owner trash it, so a photo added by hand in Drive answers 409 hand_added.
 *
 * Move and trash only touch a photo the list would find for that product (directly in a BC folder
 * or in a colour folder under it, all of them, not only the first LIST_MAX_PHOTOS); any other
 * fileId is 404, so a request cannot move or trash an unrelated Drive file.
 *
 * Errors {error, code}: 400 bad_request, 401 unauthorized, 403 forbidden, 404 not_found,
 * 409 hand_added, 503 drive_not_configured, 502 drive_error (Google's message), 500 internal.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { corsHeaders, handlePreflight, HttpError, json, requireAdmin, type VerifyJwt } from "../_shared/http.ts";
import { errorMessage, logEvent } from "../_shared/context.ts";
import { type DriveClient, DriveError, type DriveItem, FOLDER_MIME } from "../_shared/googleDrive.ts";

export const PRODUCT_ID_RE = /^BC\d{5,}$/;
export const CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const MAX_BYTES = 10 * 1024 * 1024;
export const FILE_NAME_MAX = 100;
export const DEFAULT_FILE_NAME = "photo.jpg";
export const UNCATEGORISED = "Uncategorised";
/** Most photos one list returns, and the preview size (px, long side). */
export const LIST_MAX_PHOTOS = 60;
export const THUMB_SIZE = 300;
export const FILE_ID_RE = /^[A-Za-z0-9_-]+$/;
export const ACTIONS = ["list", "move", "trash"];
const THUMB_CONCURRENCY = 6;

export type ProductRow = { productid: string; categoryid: string | null; producturl: string | null };

export type PhotosDb = {
  product(productId: string): Promise<ProductRow | null>;
  categoryName(categoryId: string): Promise<string | null>;
  /** The DB spelling of a colours.code matching case-insensitively, or null. */
  colorCode(color: string): Promise<string | null>;
  /** Sets producturl only while it is still null. */
  setProducturlIfNull(productId: string, url: string): Promise<void>;
  /** The colour of each of the product's variants (repeats allowed). */
  variantColors(productId: string): Promise<string[]>;
};

export type Deps = {
  db: PhotosDb;
  drive: DriveClient | null;
  /** The service account that also sees hand-made folders; null when its key is not set. */
  linked: DriveClient | null;
  verifyJwt: VerifyJwt;
  isAdmin: (userId: string) => Promise<boolean>;
  publicKeys: string[];
  allowedOrigins: string[];
  now?: () => Date;
};

class BadRequest extends HttpError {
  constructor(message: string) {
    super(400, message);
  }
}

class NotFound extends Error {}
class HandAdded extends Error {}

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

/** Safe characters only, at most FILE_NAME_MAX, never empty or dot-leading. */
export function sanitizeFileName(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_FILE_NAME;
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, FILE_NAME_MAX);
  return cleaned === "" ? DEFAULT_FILE_NAME : cleaned;
}

export type ListedPhoto = { fileId: string; color: string | null; thumbnail: string | null };

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const isImage = (item: DriveItem) => item.mimeType.startsWith("image/");

const FOLDER_LINK_RE = /^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?id=)([A-Za-z0-9_-]+)(?:[?&].*)?$/;

/** The folder id in a Drive folder link (.../drive/folders/<id> or .../open?id=<id>), or null. */
export function folderIdFromUrl(url: string | null): string | null {
  return url ? (FOLDER_LINK_RE.exec(url)?.[1] ?? null) : null;
}

type Drives = { drive: DriveClient; linked: DriveClient | null; db: PhotosDb };

/**
 * A photo of the product: `parent` is the folder it sits in, `bcFolder` the BC folder above it,
 * `handMade` whether that BC folder was made by hand in Drive (the app's own client cannot see it).
 */
type FoundPhoto = { item: DriveItem; color: string | null; parent: string; bcFolder: string; handMade: boolean };

/** The linked folder's children, or null when it cannot be listed or is another product's folder. */
async function linkedChildren(reader: DriveClient, productId: string, folderId: string): Promise<DriveItem[] | null> {
  try {
    const [name, children] = await Promise.all([reader.fileName(folderId), reader.listChildren([folderId])]);
    // A wrong link must not let this product's screen show or move another product's photos.
    const code = /BC\d{5,}/i.exec(name)?.[0].toUpperCase();
    if (code && code !== productId) {
      logEvent("warn", "inventory_photos_link_other_product", { productId, folder: name });
      return null;
    }
    return children;
  } catch (err) {
    // Older products carry links to deleted folders or ones this app cannot see.
    logEvent("warn", "inventory_photos_link_unlisted", { productId, error: errorMessage(err) });
    return null;
  }
}

/**
 * Every photo of a product in Drive: images directly in a BC folder first, then images in a
 * colour folder directly under one, grouped by colour folder, oldest first.
 */
async function findPhotos({ drive, linked, db }: Drives, product: ProductRow): Promise<FoundPhoto[]> {
  const productId = product.productid;
  // The service account sees the app's folders too, and photos dropped into them by hand.
  const reader = linked ?? drive;
  // producturl is the product's BC folder, so its listing starts alongside the name search
  // instead of after it. Without the service account the search alone decides which folders count.
  const hinted = folderIdFromUrl(product.producturl);
  const [named, hintedChildren] = await Promise.all([
    drive.findFoldersNamed(productId),
    hinted ? linkedChildren(reader, productId, hinted) : null,
  ]);
  const appMade = new Set(named.map((f) => f.id));
  const useHinted = hintedChildren !== null && (linked !== null || appMade.has(hinted as string));
  const rest = [...appMade].filter((id) => !useHinted || id !== hinted);
  const folderIds = useHinted ? [hinted as string, ...rest] : rest;
  const level1 = [...(useHinted ? hintedChildren : []), ...await reader.listChildren(rest)];
  const bcOf = (item: DriveItem) => item.parents.find((p) => folderIds.includes(p)) ?? "";

  const handFolder = useHinted && !appMade.has(hinted as string);
  const ownColours = handFolder ? [...new Set(await db.variantColors(productId))] : [];
  const onlyColour = ownColours.length === 1 ? ownColours[0] : null;
  const handColour = (name: string) =>
    ownColours.find((c) => c.toLowerCase() === name.trim().toLowerCase()) ?? onlyColour;

  // All colour folders in one listing.
  const colourOf = new Map<string, { color: string | null; bcFolder: string; handMade: boolean }>();
  for (const f of level1.filter((c) => c.mimeType === FOLDER_MIME)) {
    const bcFolder = bcOf(f);
    const handMade = !appMade.has(bcFolder);
    // Some hand-made folders hold other products' folders.
    if (handMade && PRODUCT_ID_RE.test(f.name.trim().toUpperCase())) continue;
    colourOf.set(f.id, { color: handMade ? handColour(f.name) : f.name, bcFolder, handMade });
  }
  const level2 = await reader.listChildren([...colourOf.keys()]);
  const colourOrder = [...colourOf.keys()];
  const parentIn = (item: DriveItem) => item.parents.find((p) => colourOf.has(p)) ?? "";

  return [
    ...level1.filter(isImage).map((item) => {
      const bcFolder = bcOf(item);
      const handMade = !appMade.has(bcFolder);
      return { item, color: handMade ? onlyColour : null, parent: bcFolder, bcFolder, handMade };
    }),
    ...level2
      .filter(isImage)
      .map((item, i) => ({ item, i, parent: parentIn(item) }))
      .sort((a, b) => colourOrder.indexOf(a.parent) - colourOrder.indexOf(b.parent) || a.i - b.i)
      .flatMap(({ item, parent }) => {
        const colour = colourOf.get(parent);
        return colour ? [{ item, parent, ...colour }] : [];
      }),
  ];
}

async function listPhotos(
  drives: Drives,
  product: ProductRow,
): Promise<{ photos: ListedPhoto[]; truncated: boolean }> {
  const productId = product.productid;
  const reader = drives.linked ?? drives.drive;
  const found = await findPhotos(drives, product);
  const shown = found.slice(0, LIST_MAX_PHOTOS);
  const photos: ListedPhoto[] = new Array(shown.length);
  let next = 0;
  const worker = async () => {
    while (next < shown.length) {
      const i = next++;
      const { item, color } = shown[i];
      let thumbnail: string | null = null;
      if (item.thumbnailLink) {
        try {
          const t = await reader.thumbnail(item.thumbnailLink, THUMB_SIZE);
          thumbnail = `data:${t.contentType};base64,${toBase64(t.bytes)}`;
        } catch (err) {
          // One missing preview must not hide the rest: the phone shows a placeholder.
          logEvent("warn", "inventory_photo_thumbnail_failed", { productId, fileId: item.id, error: errorMessage(err) });
        }
      }
      photos[i] = { fileId: item.id, color, thumbnail };
    }
  };
  await Promise.all(Array.from({ length: Math.min(THUMB_CONCURRENCY, shown.length) }, worker));
  return { photos, truncated: found.length > shown.length };
}

/** The product's photo with this id, searching all of them (not only the listed first 60). */
async function ownedPhoto(drives: Drives, product: ProductRow, fileId: string): Promise<FoundPhoto> {
  const photo = (await findPhotos(drives, product)).find((p) => p.item.id === fileId);
  if (!photo) throw new NotFound(`photo ${fileId} is not a photo of ${product.productid}`);
  return photo;
}

/** Trashes as the shop account, which can only touch files this app uploaded. */
async function trashPhoto(drive: DriveClient, fileId: string): Promise<void> {
  try {
    await drive.trashFile(fileId);
  } catch (err) {
    const unseen = err instanceof DriveError &&
      (err.status === 404 || (err.status === 403 && /has not granted the app/i.test(err.message)));
    if (unseen) throw new HandAdded(`photo ${fileId} was added in Drive by hand; delete it there`);
    throw err;
  }
}

function requireFileId(raw: unknown): string {
  if (typeof raw !== "string" || !FILE_ID_RE.test(raw)) throw new BadRequest("fileId must be a Drive file id");
  return raw;
}

function timestamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(".", "");
}

function decodeBase64(raw: unknown): Uint8Array {
  if (typeof raw !== "string" || raw === "") throw new BadRequest("dataBase64 must be a non-empty base64 string");
  // Reject before decoding anything far over the limit.
  if (raw.length > Math.ceil(MAX_BYTES / 3) * 4 + 4) throw new BadRequest("photo is larger than 10 MB");
  let bin: string;
  try {
    bin = atob(raw);
  } catch {
    throw new BadRequest("dataBase64 is not valid base64");
  }
  if (bin.length < 1) throw new BadRequest("photo is empty");
  if (bin.length > MAX_BYTES) throw new BadRequest("photo is larger than 10 MB");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function handler(req: Request, deps: Deps): Promise<Response> {
  const preflight = handlePreflight(req, deps.allowedOrigins);
  if (preflight) return preflight;
  const cors = corsHeaders(req, deps.allowedOrigins);
  const fail = (status: number, code: string, error: string) => json(status, { error, code }, cors);
  if (req.method !== "POST") return fail(405, "method_not_allowed", "POST only");

  let productId = "";
  try {
    await requireAdmin(req, deps.verifyJwt, deps.isAdmin, deps.publicKeys);
    if (!deps.drive) return fail(503, "drive_not_configured", "Google Drive is not set up yet");
    const drive = deps.drive;
    const drives: Drives = { drive, linked: deps.linked, db: deps.db };

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      throw new BadRequest("body must be a JSON object");
    }

    productId = typeof body.productId === "string" ? body.productId.trim().toUpperCase() : "";
    if (!PRODUCT_ID_RE.test(productId)) throw new BadRequest("productId must look like BC25001");

    if (body.action !== undefined && !ACTIONS.includes(body.action as string)) {
      throw new BadRequest("action must be list, move, trash or left out");
    }
    if (body.action === "list") {
      const product = await deps.db.product(productId);
      if (!product) throw new NotFound(`product ${productId} not found`);
      const listed = await listPhotos(drives, product);
      logEvent("info", "inventory_photos_listed", { productId, count: listed.photos.length, truncated: listed.truncated });
      return json(200, listed, cors);
    }
    if (body.action === "move") {
      const fileId = requireFileId(body.fileId);
      const colorIn = typeof body.color === "string" ? body.color.trim() : "";
      if (colorIn === "") throw new BadRequest("color must be a colour code");
      const color = await deps.db.colorCode(colorIn);
      if (color === null) throw new BadRequest(`unknown colour ${colorIn}`);
      const product = await deps.db.product(productId);
      if (!product) throw new NotFound(`product ${productId} not found`);
      const photo = await ownedPhoto(drives, product, fileId);
      const mover = drives.linked ?? drive;
      // A folder made by the shop account stays visible to later uploads.
      const target = await (photo.handMade ? mover : drive).findOrCreateFolder(color, photo.bcFolder);
      if (target !== photo.parent) await mover.moveFile(fileId, photo.parent, target);
      logEvent("info", "inventory_photo_moved", { productId, fileId, color });
      return json(200, { fileId, color }, cors);
    }
    if (body.action === "trash") {
      const fileId = requireFileId(body.fileId);
      const product = await deps.db.product(productId);
      if (!product) throw new NotFound(`product ${productId} not found`);
      await ownedPhoto(drives, product, fileId);
      await trashPhoto(drive, fileId);
      logEvent("info", "inventory_photo_trashed", { productId, fileId });
      return json(200, { fileId }, cors);
    }

    const contentType = body.contentType;
    if (typeof contentType !== "string" || !CONTENT_TYPES.includes(contentType)) {
      throw new BadRequest(`contentType must be one of ${CONTENT_TYPES.join(", ")}`);
    }
    if (body.color !== undefined && body.color !== null && typeof body.color !== "string") {
      throw new BadRequest("color must be a colour code or null");
    }
    const colorIn = typeof body.color === "string" ? body.color.trim() : "";
    const bytes = decodeBase64(body.dataBase64);
    const fileName = `${timestamp(deps.now?.() ?? new Date())}-${sanitizeFileName(body.fileName)}`;

    const color = colorIn === "" ? null : await deps.db.colorCode(colorIn);
    if (colorIn !== "" && color === null) throw new BadRequest(`unknown colour ${colorIn}`);

    const product = await deps.db.product(productId);
    if (!product) throw new NotFound(`product ${productId} not found`);
    const category = product.categoryid === null
      ? UNCATEGORISED
      : (await deps.db.categoryName(product.categoryid)) ?? UNCATEGORISED;

    const categoryFolder = await drive.findOrCreateFolder(category, drive.rootId);
    const productFolder = await drive.findOrCreateFolder(productId, categoryFolder);
    const target = color === null ? productFolder : await drive.findOrCreateFolder(color, productFolder);
    const fileId = await drive.uploadFile(target, fileName, contentType, bytes);

    const productUrl = folderUrl(productFolder);
    const producturlKept = product.producturl !== null && product.producturl !== productUrl;
    if (product.producturl === null) await deps.db.setProducturlIfNull(productId, productUrl);

    logEvent("info", "inventory_photo_uploaded", { productId, color, bytes: bytes.length, fileId, producturlKept });
    return json(200, { fileId, folderUrl: productUrl, producturlKept }, cors);
  } catch (err) {
    if (err instanceof NotFound) return fail(404, "not_found", err.message);
    if (err instanceof HandAdded) return fail(409, "hand_added", err.message);
    if (err instanceof HttpError) {
      const code = err.status === 400 ? "bad_request" : err.status === 401 ? "unauthorized" : "forbidden";
      return fail(err.status, code, err.message);
    }
    if (err instanceof DriveError) {
      logEvent("error", "inventory_photo_failed", { productId, status: err.status, error: err.message });
      return fail(502, "drive_error", err.message);
    }
    logEvent("error", "inventory_photo_failed", { productId, error: errorMessage(err) });
    return fail(500, "internal", "internal error");
  }
}

/** PhotosDb backed by the service-role client (bypasses RLS; Edge Functions only). */
export function supabasePhotosDb(client: SupabaseClient): PhotosDb {
  const fail = (what: string, message: string) => new Error(`${what}: ${message}`);
  return {
    async product(productId) {
      const { data, error } = await client
        .from("products")
        .select("productid, categoryid, producturl")
        .eq("productid", productId)
        .maybeSingle();
      if (error) throw fail("products lookup", error.message);
      return data as ProductRow | null;
    },
    async categoryName(categoryId) {
      const { data, error } = await client.from("categories").select("name").eq("categoryid", categoryId).maybeSingle();
      if (error) throw fail("categories lookup", error.message);
      return typeof data?.name === "string" && data.name.trim() !== "" ? data.name : null;
    },
    async colorCode(color) {
      // ilike without wildcards = case-insensitive equality; escape the pattern characters.
      const pattern = color.replace(/[\\%_]/g, (c) => `\\${c}`);
      const { data, error } = await client.from("colors").select("code").ilike("code", pattern).limit(1);
      if (error) throw fail("colors lookup", error.message);
      return data && data.length > 0 ? String(data[0].code) : null;
    },
    async variantColors(productId) {
      const { data, error } = await client.from("productsizecolors").select("color").eq("productid", productId);
      if (error) throw fail("productsizecolors lookup", error.message);
      return (data ?? []).map((v) => v.color).filter((c): c is string => typeof c === "string" && c !== "");
    },
    async setProducturlIfNull(productId, url) {
      const { error } = await client
        .from("products")
        .update({ producturl: url })
        .eq("productid", productId)
        .is("producturl", null);
      if (error) throw fail("products producturl update", error.message);
    },
  };
}
