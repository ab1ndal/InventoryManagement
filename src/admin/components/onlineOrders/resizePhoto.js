import { encodeJpeg } from "../../lib/encodeJpeg";

const MAX_SIDE_PX = 1600;
const JPEG_QUALITY = 0.82;

// Customers load packed photos on a phone, so a full-size camera file is too heavy. Re-encoding also
// drops EXIF, including the GPS position phones embed. A photo the browser cannot decode goes up
// as it is, because the photo must never hold up packing; the server still checks its type and size.
export async function resizePhoto(file, { maxSidePx = MAX_SIDE_PX } = {}) {
  try {
    const blob = await encodeJpeg(file, { maxSidePx, quality: JPEG_QUALITY });
    return new File([blob], file.name, { type: "image/jpeg" });
  } catch (err) {
    console.warn("photo not resized", { name: file.name, size: file.size, message: err.message });
    return file;
  }
}
