import { getCollection } from "./collections";
import { isSpecialSize } from "./sizes";

// Men's coat-pant suits that are not on the Men page: "Suit (3 Pc)" was kept
// off it as possibly mixed with women's kurta suits, but every one is a men's
// coat-pant suit (checked against the live catalogue 2026-12-05).
const MEN_EXTRA_CATEGORY_IDS = ["S3P", "SJ-3P"];

/**
 * Which size guide (a SIZE_GUIDES key) fits a product category: kids for the
 * child categories ("C-…"), men for the Men collection's categories plus the
 * men's suits above, women for everything else.
 * @param {string|null|undefined} categoryid
 * @returns {"women"|"men"|"kids"}
 */
export function sizeGuideGroup(categoryid) {
  if (!categoryid) return "women";
  if (categoryid.startsWith("C-")) return "kids";
  if (getCollection("men").categoryIds.includes(categoryid) || MEN_EXTRA_CATEGORY_IDS.includes(categoryid)) {
    return "men";
  }
  return "women";
}

/**
 * A size guide helps only when the product comes in a fitted size: one sold
 * only as free size, unstitched or semi-stitched has nothing to pick. With no
 * sizes known the guide stays.
 * @param {string[]} sizes the product's variant size codes
 */
export function showsSizeGuide(sizes = []) {
  return sizes.length === 0 || sizes.some((code) => !isSpecialSize(code));
}
