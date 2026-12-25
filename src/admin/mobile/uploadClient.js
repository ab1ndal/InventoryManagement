import { supabase } from "lib/supabaseClient";

// Phone side of the inventory-photos edge function
// (docs/superpowers/specs/2026-12-03-mobile-add-item-design.md, "Edge function").
// functions.invoke sends the signed-in admin's access token and the anon key.

const MESSAGES = {
  bad_request: "This photo was not accepted",
  not_found: "This BC code is not in the system",
  drive_not_configured: "Photo upload isn't set up yet — ask Abhinav",
  drive_error: "Google Drive had a problem saving this photo. Try again.",
  hand_added: "This photo was added in Google Drive. Tap Open folder and delete it there.",
  network: "Could not reach the server. Check the internet and try again.",
};

export class PhotoUploadError extends Error {
  constructor(message, { code = null, status = null, detail = null } = {}) {
    super(message);
    this.name = "PhotoUploadError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function plainMessage(code, detail) {
  if (code === "bad_request" && detail) return `${MESSAGES.bad_request}: ${detail}`;
  return MESSAGES[code] ?? (detail ? `Upload failed: ${detail}` : "Upload failed. Try again.");
}

// FunctionsHttpError keeps the Response in `context`; network errors have none.
async function toUploadError(error, what, context) {
  const response = error.context;
  if (response && typeof response.json === "function") {
    const body = await response.json().catch(() => null);
    const code = body?.code ?? null;
    console.error(`[inventory-photos] ${what} failed`, { ...context, status: response.status, code, error: body?.error });
    return new PhotoUploadError(plainMessage(code, body?.error), { code, status: response.status, detail: body?.error ?? null });
  }
  console.error(`[inventory-photos] ${what} failed`, { ...context, message: error.message });
  return new PhotoUploadError(MESSAGES.network, { code: "network", detail: error.message });
}

/**
 * The photos already in Drive for a BC code: { photos: [{ fileId, color, thumbnail }], truncated }.
 * `thumbnail` is a data: URL, or null when Drive has no preview yet. Throws PhotoUploadError.
 */
export async function listDrivePhotos(productId) {
  const { data, error } = await supabase.functions.invoke("inventory-photos", {
    body: { action: "list", productId },
  });
  if (!error) return data;
  throw await toUploadError(error, "list", { productId });
}

/**
 * Uploads one prepared photo to the product's Drive folder.
 * Resolves { fileId, folderUrl, producturlKept }; throws PhotoUploadError with a message
 * staff can read and the server's `code`.
 */
export async function uploadPhoto({ productId, color, fileName, contentType, dataBase64 }) {
  const { data, error } = await supabase.functions.invoke("inventory-photos", {
    body: { productId, color: color ?? null, fileName, contentType, dataBase64 },
  });
  if (!error) return data;
  throw await toUploadError(error, "upload", { productId, fileName });
}

/** Moves a photo already in Drive into `color`'s folder. Resolves { fileId, color }; throws PhotoUploadError. */
export async function movePhoto({ productId, fileId, color }) {
  const { data, error } = await supabase.functions.invoke("inventory-photos", {
    body: { action: "move", productId, fileId, color },
  });
  if (!error) return data;
  throw await toUploadError(error, "move", { productId, fileId, color });
}

/** Moves a photo already in Drive to Drive's trash. Resolves { fileId }; throws PhotoUploadError. */
export async function trashPhoto({ productId, fileId }) {
  const { data, error } = await supabase.functions.invoke("inventory-photos", {
    body: { action: "trash", productId, fileId },
  });
  if (!error) return data;
  throw await toUploadError(error, "trash", { productId, fileId });
}
