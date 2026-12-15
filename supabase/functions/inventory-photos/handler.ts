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
 * Errors {error, code}: 400 bad_request, 401 unauthorized, 403 forbidden, 404 not_found,
 * 503 drive_not_configured, 502 drive_error (Google's message), 500 internal.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { corsHeaders, handlePreflight, HttpError, json, requireAdmin, type VerifyJwt } from "../_shared/http.ts";
import { errorMessage, logEvent } from "../_shared/context.ts";
import { type DriveClient, DriveError } from "../_shared/googleDrive.ts";

export const PRODUCT_ID_RE = /^BC\d{5,}$/;
export const CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const MAX_BYTES = 10 * 1024 * 1024;
export const FILE_NAME_MAX = 100;
export const DEFAULT_FILE_NAME = "photo.jpg";
export const UNCATEGORISED = "Uncategorised";

export type ProductRow = { productid: string; categoryid: string | null; producturl: string | null };

export type PhotosDb = {
  product(productId: string): Promise<ProductRow | null>;
  categoryName(categoryId: string): Promise<string | null>;
  /** The DB spelling of a colours.code matching case-insensitively, or null. */
  colorCode(color: string): Promise<string | null>;
  /** Sets producturl only while it is still null. */
  setProducturlIfNull(productId: string, url: string): Promise<void>;
};

export type Deps = {
  db: PhotosDb;
  drive: DriveClient | null;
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

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

/** Safe characters only, at most FILE_NAME_MAX, never empty or dot-leading. */
export function sanitizeFileName(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_FILE_NAME;
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, FILE_NAME_MAX);
  return cleaned === "" ? DEFAULT_FILE_NAME : cleaned;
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
