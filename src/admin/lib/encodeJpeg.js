/**
 * Shrinks a photo to at most maxSidePx on its longest side and re-encodes it as a JPEG blob,
 * which also drops EXIF, including the GPS position phones embed. Throws for a photo the browser
 * cannot decode, such as HEIC outside Safari.
 */
export async function encodeJpeg(file, { maxSidePx, quality }) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSidePx / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  // JPEG has no transparency: without this a transparent PNG turns black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("the browser could not encode the photo");
  return blob;
}
