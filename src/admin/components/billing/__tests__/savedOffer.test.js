import { computeBillTotals, separateSavedOffer } from "../billUtils";
import { buildBillItemsPayload, backCalcDiscountPct } from "../stockHelpers";

const line = (id, mrp, extra = {}) => ({
  _id: id, mrp, quantity: 1, quickDiscountPct: 0, alteration_charge: 0, stitchType: "unstitched", category: "SAR", ...extra,
});

// Save the bill, then read its lines back as the form does: one discount figure per line.
const saveAndReopen = (items, codes, discounts, docType) => {
  const before = computeBillTotals(items, codes, discounts, 0, 0, docType);
  const rows = buildBillItemsPayload(1, items, 0, before.overallDiscount, docType);
  const saved = Object.fromEntries(items.map((it, i) => [it._id, rows[i].discount_total]));
  const reopened = items.map((it, i) => ({
    ...it, quickDiscountPct: backCalcDiscountPct(rows[i].discount_total, it.mrp, it.quantity),
  }));
  const { items: split } = separateSavedOffer(reopened, saved, codes, discounts);
  return { before, after: computeBillTotals(split, codes, discounts, 0, 0, docType), split };
};

const twoLines = [line("a", 1000, { quickDiscountPct: 10 }), line("b", 3000, { quantity: 2, quickDiscountPct: 5 })];
const offers = {
  "flat amount": [{ code: "X", type: "flat", value: 500 }],
  "flat with a minimum": [{ code: "X", type: "flat", value: 500, min_total: 6500 }],
  percentage: [{ code: "X", type: "percentage", value: 15 }],
  "capped percentage": [{ code: "X", type: "percentage", value: 50, max_discount: 700 }],
  "buy one get one": [{ code: "X", type: "buy_x_get_y", rules: { buy_qty: 1, get_qty: 1 } }],
};

describe.each(["bos", "invoice"])("reopening a saved %s with an offer", (docType) => {
  test.each(Object.entries(offers))("%s is taken off once", (_name, discounts) => {
    const { before, after, split } = saveAndReopen(twoLines, ["X"], discounts, docType);
    expect(before.overallDiscount).toBeGreaterThan(0);
    expect(Math.abs(after.grandTotal - before.grandTotal)).toBeLessThanOrEqual(0.02);
    expect(after.overallDiscount).toBeCloseTo(before.overallDiscount, 1);
    expect(split[0].quickDiscountPct).toBeCloseTo(10, 1);
    expect(split[1].quickDiscountPct).toBeCloseTo(5, 1);
  });

  test("two offers and an alteration keep the total", () => {
    const items = [line("a", 2000, { alteration_charge: 210 }), line("b", 900)];
    const discounts = [{ code: "X", type: "flat", value: 300 }, { code: "Y", type: "percentage", value: 10 }];
    const { before, after } = saveAndReopen(items, ["X", "Y"], discounts, docType);
    expect(Math.abs(after.grandTotal - before.grandTotal)).toBeLessThanOrEqual(0.02);
  });

  test("a fixed price keeps the total", () => {
    const { before, after } = saveAndReopen([line("a", 1800), line("b", 1700)], ["X"], [
      { code: "X", type: "fixed_price", rules: { fixed_total: 1500 } },
    ], docType);
    expect(Math.abs(after.grandTotal - before.grandTotal)).toBeLessThanOrEqual(0.02);
  });
});

test("an offer stored on one line only (an online order) keeps the total", () => {
  const items = [line("a", 110), line("b", 500, { quickDiscountPct: 100 })];
  const discounts = [{ code: "X", type: "flat", value: 500 }];
  const { items: split } = separateSavedOffer(items, { a: 0, b: 500 }, ["X"], discounts);
  expect(computeBillTotals(split, ["X"], discounts, 0, 0, "bos").grandTotal).toBeCloseTo(110, 2);
});

test("a bill whose offer is worth nothing is left exactly as it was", () => {
  const items = [line("a", 1000, { quickDiscountPct: 12.345 })];
  expect(separateSavedOffer(items, { a: 123.45 }, ["X"], [{ code: "X", type: "percentage", value: 0 }]).items).toBe(items);
  expect(separateSavedOffer(items, { a: 123.45 }, [], []).items).toBe(items);
});

test("an offer whose minimum the saved bill did not meet is not taken off on reopening", () => {
  const discounts = [{ code: "X", type: "flat", value: 500, min_total: 2000 }];
  const { before, after } = saveAndReopen([line("a", 2100, { quickDiscountPct: (200 / 2100) * 100 })], ["X"], discounts, "bos");
  expect(before.grandTotal).toBe(1900);
  expect(after.grandTotal).toBeCloseTo(1900, 2);
});

test("an offer made bigger after the bill was saved reports how far the total moved", () => {
  const saved = { a: 100 };
  const items = [line("a", 1000, { quickDiscountPct: 10 })];
  expect(separateSavedOffer(items, saved, ["X"], [{ code: "X", type: "flat", value: 100 }]).drift).toBeCloseTo(0, 2);
  expect(separateSavedOffer(items, saved, ["X"], [{ code: "X", type: "flat", value: 400 }]).drift).toBeCloseTo(-300, 2);
});
