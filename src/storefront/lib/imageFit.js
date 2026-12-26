// How much taller than the frame a photo may be and still be cropped. A 3:4
// photo saved a few pixels off 3:4 should fill the frame, not gain thin
// blurred strips at its sides.
export const TALL_TOLERANCE = 0.02;

/**
 * Choose how a photo fills its frame. Photos as wide as the frame or wider
 * (square, 3:4) fill it edge to edge: anchored to the top, the crop only trims
 * plain backdrop at the sides. Taller photos (9:16) would lose the bottom of
 * the garment that way, so they are shown whole instead.
 * Unknown sizes (zero or missing) keep the cover look.
 * @param {number} naturalW  photo width in pixels
 * @param {number} naturalH  photo height in pixels
 * @param {number} boxW  rendered frame width
 * @param {number} boxH  rendered frame height
 * @returns {"cover"|"contain"}
 */
export function chooseFit(naturalW, naturalH, boxW, boxH) {
  if (!(naturalW > 0 && naturalH > 0 && boxW > 0 && boxH > 0)) return "cover";
  const photoRatio = naturalH / naturalW;
  const frameRatio = boxH / boxW;
  return photoRatio > frameRatio * (1 + TALL_TOLERANCE) ? "contain" : "cover";
}
