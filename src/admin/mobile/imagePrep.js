import { encodeJpeg } from "../lib/encodeJpeg";

const MAX_SIDE_PX = 2048;
const JPEG_QUALITY = 0.85;

// Types the inventory-photos function accepts, for a file the browser gave no type (some
// Android galleries leave HEIC files untyped).
const TYPE_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("could not read the photo"));
    reader.readAsDataURL(blob);
  });
}

function jpegName(name) {
  const stem = String(name || "photo").replace(/\.[^./]+$/, "");
  return `${stem || "photo"}.jpg`;
}

/**
 * Shrinks a camera or gallery photo to at most 2048 px on its longest side and re-encodes it
 * as JPEG (which also drops EXIF, including GPS). A photo the browser cannot decode, such as
 * HEIC outside Safari, is sent as it is; the server checks its type and size.
 * Returns { base64 (no data: prefix), contentType, fileName }.
 */
export async function prepareImage(file, { maxSidePx = MAX_SIDE_PX } = {}) {
  try {
    const blob = await encodeJpeg(file, { maxSidePx, quality: JPEG_QUALITY });
    return { base64: await blobToBase64(blob), contentType: "image/jpeg", fileName: jpegName(file.name) };
  } catch (err) {
    console.warn("photo not resized", { name: file.name, size: file.size, message: err.message });
    const extension = String(file.name || "").split(".").pop().toLowerCase();
    return {
      base64: await blobToBase64(file),
      contentType: file.type || TYPE_BY_EXTENSION[extension] || "application/octet-stream",
      fileName: file.name || "photo",
    };
  }
}
