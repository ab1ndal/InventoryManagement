import { supabase } from "lib/supabaseClient";

// Phone side of the inventory-photos edge function
// (docs/superpowers/specs/2026-12-03-mobile-add-item-design.md, "Edge function").
// functions.invoke sends the signed-in admin's access token and the anon key.

const MESSAGES = {
  bad_request: "This photo was not accepted",
  not_found: "This BC code is not in the system",
  drive_not_configured: "Photo upload isn't set up yet — ask Abhinav",
  drive_error: "Google Drive had a problem saving this photo. Try again.",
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

  // FunctionsHttpError keeps the Response in `context`; network errors have none.
  const response = error.context;
  if (response && typeof response.json === "function") {
    const body = await response.json().catch(() => null);
    const code = body?.code ?? null;
    console.error("[inventory-photos] upload failed", { productId, fileName, status: response.status, code, error: body?.error });
    throw new PhotoUploadError(plainMessage(code, body?.error), { code, status: response.status, detail: body?.error ?? null });
  }
  console.error("[inventory-photos] upload failed", { productId, fileName, message: error.message });
  throw new PhotoUploadError(MESSAGES.network, { code: "network", detail: error.message });
}
